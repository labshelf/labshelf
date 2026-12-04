// Runs LabShelf's relay and share Worker code on a Node http server bound to 127.0.0.1, so two clients can collaborate live, and share links work,
// without Cloudflare. Dev only: `LABSHELF_DEV_RELAY_SECRET=<secret> node scripts/dev/localRelay.mjs --port 8787 [--data <dir>]`.
// The Durable Objects (Room, Inbox, Mirror) run on node:sqlite, in memory or in files under --data; sockets go through `ws`.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import { WebSocketServer } from "ws";

const coreSrc = join(dirname(fileURLToPath(import.meta.url)), "../../packages/core/src");
const HOST = "127.0.0.1";
/** Set by the ROOM stub on an authorised upgrade, so the server bridges the socket instead of Cloudflare's WebSocketPair. */
const UPGRADE_HEADER = "x-local-relay-upgrade";

// The relay code reaches the spell checker through the core barrels but never starts it (see bundleRelayWorker.mjs).
const noSpellChecker = {
  name: "no-spell-checker",
  setup(builder) {
    builder.onResolve({ filter: /^hunspell-asm(\/|$)/ }, (args) => ({ path: args.path, namespace: "no-spell-checker" }));
    builder.onLoad({ filter: /.*/, namespace: "no-spell-checker" }, () => ({ contents: "export {};", loader: "js" }));
  },
};

const ENTRY = `
export { answerRelayRequest, answerShareRequest } from "./relay/worker/answerRelayRequest.js";
export { Room } from "./relay/worker/room.js";
export { Inbox } from "./relay/worker/inbox.js";
export { Mirror } from "./relay/worker/mirror.js";
export { decodeServerMessage, encodeRelayMessage, MAX_RELAY_MESSAGE_BYTES, RELAY_PATH } from "./relay/index.js";
export { addRelayShare, fetchTicket } from "./collab/relays/relayTransport.js";
export { SHARE_PATH } from "./relay/relayPaths.js";
`;

let relayCode;

/** The relay Worker code and the client requests of core, bundled for Node from the TypeScript sources. */
export async function loadRelayCode() {
  if (relayCode) { return relayCode; }
  const result = await build({
    stdin: { contents: ENTRY, resolveDir: coreSrc, sourcefile: "localRelayEntry.ts", loader: "ts" },
    bundle: true, format: "esm", platform: "node", target: "node22", write: false, logLevel: "silent", plugins: [noSpellChecker],
  });
  const file = join(mkdtempSync(join(tmpdir(), "labshelf-local-relay-")), "relay.mjs");
  writeFileSync(file, result.outputFiles[0].text);
  relayCode = await import(pathToFileURL(file).href);
  return relayCode;
}

/** Cloudflare's `sql.exec` over node:sqlite: blobs travel as ArrayBuffer, a script without bindings runs whole. */
function createSql(db) {
  const cursorOf = (rows) => ({ toArray: () => rows, [Symbol.iterator]: () => rows[Symbol.iterator]() });
  return {
    exec(query, ...bindings) {
      if (bindings.length === 0 && /;\s*\S/.test(query)) { db.exec(query); return cursorOf([]); }
      const args = bindings.map((value) => (value instanceof ArrayBuffer ? new Uint8Array(value) : value));
      const rows = db.prepare(query).all(...args);
      return cursorOf(rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) =>
        [key, value instanceof Uint8Array ? value.slice().buffer : value]))));
    },
  };
}

function createTransactionSync(db) {
  return (work) => {
    db.exec("SAVEPOINT work");
    try {
      const result = work();
      db.exec("RELEASE work");
      return result;
    } catch (error) {
      db.exec("ROLLBACK TO work");
      db.exec("RELEASE work");
      throw error;
    }
  };
}

/** Workers KV over one SQLite table, read as streams like the real namespace. */
function createKv(db) {
  db.exec("CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value BLOB NOT NULL)");
  return {
    get: async (key) => {
      const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(key);
      return row ? new Response(row.value).body : null;
    },
    put: async (key, value) => { db.prepare("INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)").run(key, new Uint8Array(value)); },
    delete: async (key) => { db.prepare("DELETE FROM kv WHERE key = ?").run(key); },
  };
}

/** A Hibernation API socket over a `ws` socket; the attachment lives in memory, since nothing hibernates here. */
class BridgedConnection {
  constructor(socket) { this.socket = socket; this.attachment = undefined; }
  send(data) { this.socket.send(data, { binary: true }); }
  serializeAttachment(value) { this.attachment = structuredClone(value); }
  deserializeAttachment() { return structuredClone(this.attachment); }
}

/** One Durable Object instance per class and name, each on its own SQLite database. */
function createObjects(code, dataDir) {
  const open = (name) => {
    if (!dataDir) { return new DatabaseSync(":memory:"); }
    return new DatabaseSync(join(dataDir, `${name.replace(/[^A-Za-z0-9_-]/g, "_")}.sqlite`));
  };
  const rooms = new Map();
  const inboxes = new Map();
  const mirrors = new Map();
  const roomFor = (shareId) => {
    if (!rooms.has(shareId)) {
      const sockets = [];
      const state = {
        storage: { sql: createSql(open(`room-${shareId}`)) },
        acceptWebSocket: (socket) => { sockets.push(socket); },
        getWebSockets: () => [...sockets],
      };
      rooms.set(shareId, { room: new code.Room(state), sockets });
    }
    return rooms.get(shareId);
  };
  const inboxFor = (name) => inboxes.get(name)
    ?? inboxes.set(name, new code.Inbox({ storage: { sql: createSql(open(`inbox-${name}`)) } })).get(name);
  const mirrorFor = (name) => {
    if (!mirrors.has(name)) {
      const db = open(`mirror-${name}`);
      mirrors.set(name, new code.Mirror({ storage: { sql: createSql(db), transactionSync: createTransactionSync(db) } }, {}));
    }
    return mirrors.get(name);
  };
  return { roomFor, inboxFor, mirrorFor };
}

function createEnv(objects, ownerSecret, dataDir) {
  const namespace = (fetchFor) => ({ idFromName: (name) => name, get: (id) => ({ fetch: (request) => fetchFor(id, request) }) });
  return {
    OWNER_SECRET: ownerSecret,
    KV: createKv(dataDir ? new DatabaseSync(join(dataDir, "kv.sqlite")) : new DatabaseSync(":memory:")),
    // The Worker hands an upgrade to the Room only after its ticket check; the server then bridges the socket itself.
    ROOM: namespace(async (id, request) => (request.headers.get("Upgrade")?.toLowerCase() === "websocket"
      ? new Response(null, { status: 200, headers: { [UPGRADE_HEADER]: id } })
      : objects.roomFor(id).room.fetch(request))),
    INBOX: namespace((id, request) => objects.inboxFor(id).fetch(request)),
    MIRROR: namespace((id, request) => objects.mirrorFor(id).fetch(request)),
  };
}

function toHeaders(nodeHeaders) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(nodeHeaders)) {
    for (const item of Array.isArray(value) ? value : [value]) { if (item !== undefined) { headers.append(name, item); } }
  }
  return headers;
}

async function toRequest(req, origin) {
  const method = req.method ?? "GET";
  const chunks = [];
  if (method !== "GET" && method !== "HEAD") { for await (const chunk of req) { chunks.push(chunk); } }
  return new Request(new URL(req.url ?? "/", origin), {
    method, headers: toHeaders(req.headers), ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
  });
}

/** Starts the relay; `port` 0 picks a free port. Resolves with its `http://127.0.0.1:<port>` URL and a `close`. */
export async function startLocalRelay({ port, ownerSecret, dataDir, log = (line) => console.log(line) }) {
  if (!ownerSecret) { throw new Error("localRelay: the owner secret is required (LABSHELF_DEV_RELAY_SECRET)"); }
  if (dataDir) { mkdirSync(dataDir, { recursive: true }); }
  const code = await loadRelayCode();
  const objects = createObjects(code, dataDir);
  const env = createEnv(objects, ownerSecret, dataDir);
  const wss = new WebSocketServer({ noServer: true, maxPayload: code.MAX_RELAY_MESSAGE_BYTES });
  let origin = `http://${HOST}:${port}`;

  // The deployed relay and share Workers are two; here one server answers both, so Share Deck as Link works against it too.
  const answer = (request) => (new URL(request.url).pathname.startsWith(code.SHARE_PATH.prefix) ? code.answerShareRequest(request, env) : code.answerRelayRequest(request, env));
  const server = createServer(async (req, res) => {
    try {
      const response = await answer(await toRequest(req, origin));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      log(`localRelay: ${req.method} ${req.url} failed: ${error?.stack ?? error}`);
      if (!res.headersSent) { res.writeHead(500); }
      res.end();
    }
  });

  server.on("upgrade", async (req, socket, head) => {
    try {
      const response = await code.answerRelayRequest(await toRequest(req, origin), env);
      const shareId = response.headers.get(UPGRADE_HEADER);
      if (!shareId) {
        const body = Buffer.from(await response.arrayBuffer());
        socket.end(`HTTP/1.1 ${response.status} ${response.statusText || "Refused"}\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`);
        log(`localRelay: refused socket ${req.url?.split("?")[0]} (${response.status})`);
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => bridge(ws, shareId));
    } catch (error) {
      log(`localRelay: upgrade ${req.url?.split("?")[0]} failed: ${error?.stack ?? error}`);
      socket.destroy();
    }
  });

  function bridge(ws, shareId) {
    const { room, sockets } = objects.roomFor(shareId);
    const connection = new BridgedConnection(ws);
    room.admit(connection);
    const peer = connection.deserializeAttachment().id;
    log(`localRelay: connect share=${shareId} peer=${peer} (${sockets.length} connected)`);
    ws.on("message", (data, isBinary) => {
      if (!isBinary) { room.webSocketMessage(connection, data.toString()); return; }
      const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data);
      room.webSocketMessage(connection, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    });
    ws.on("error", (error) => { log(`localRelay: socket share=${shareId} peer=${peer} failed: ${error.message}`); });
    ws.on("close", () => {
      sockets.splice(sockets.indexOf(connection), 1);
      room.webSocketClose(connection);
      log(`localRelay: disconnect share=${shareId} peer=${peer} (${sockets.length} connected)`);
    });
  }

  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, HOST, resolve); });
  origin = `http://${HOST}:${server.address().port}`;
  return {
    url: origin,
    close: () => new Promise((resolve) => {
      for (const client of wss.clients) { client.terminate(); }
      wss.close();
      server.close(() => resolve());
    }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { port: { type: "string", default: "8787" }, data: { type: "string" } } });
  const ownerSecret = process.env.LABSHELF_DEV_RELAY_SECRET;
  if (!ownerSecret) {
    console.error("localRelay: set LABSHELF_DEV_RELAY_SECRET to the owner secret clients will use");
    process.exit(1);
  }
  const relay = await startLocalRelay({ port: Number(values.port), ownerSecret, dataDir: values.data });
  console.log(`localRelay: listening on ${relay.url} (${values.data ? `data in ${values.data}` : "in memory"})`);
}
