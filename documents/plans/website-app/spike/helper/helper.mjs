// SPIKE (throwaway, website-app 1.1): loopback WebSocket "Helper" on a fixed port with fallback,
// Origin and Host checks, a native confirm dialog and a pairing secret. No dependencies.
// Usage: node helper.mjs [--log file] [--confirm dialog|approve|deny] [--skip n]
//   --skip n occupies nothing itself; it starts the search at the n-th port (to exercise the page's fallback search).
import { createServer } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { execFile } from "node:child_process";
import { appendFileSync } from "node:fs";

const PORTS = [27183, 27184, 27185, 27186, 27187, 27188, 27189, 27190];
const ALLOWED_ORIGINS = new Set(["https://labshelf.org"]);
const HELPER_ID = "labshelf-helper";
const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const LOG = arg("--log", undefined);
const CONFIRM = arg("--confirm", "dialog");
const SKIP = Number(arg("--skip", "0"));
// Spike only: an extra origin for the Firefox run without the proxy (page at https://labshelf.org:8443).
if (arg("--extra-origin")) ALLOWED_ORIGINS.add(arg("--extra-origin"));
const instanceId = randomBytes(6).toString("hex");
const secrets = new Set(); // sha256 of granted secrets (spike: in memory)

function log(event, data = {}) {
  const line = JSON.stringify({ t: new Date().toISOString(), event, ...data });
  console.log(line);
  if (LOG) appendFileSync(LOG, line + "\n");
}

// --- Native confirm dialog (macOS osascript; Windows/Linux variants documented in spike-helper.md) ---
function confirmPairing(origin) {
  if (CONFIRM === "approve") return Promise.resolve({ approved: true, how: "auto-approve flag" });
  if (CONFIRM === "deny") return Promise.resolve({ approved: false, how: "auto-deny flag" });
  const script = `display dialog "Allow ${origin} to use LabShelf Helper on this computer?" with title "LabShelf Helper" buttons {"Deny", "Allow"} default button "Deny" cancel button "Deny" giving up after 3`;
  const started = Date.now();
  return new Promise((resolve) => {
    execFile("osascript", ["-e", script], (error, stdout, stderr) => {
      const out = String(stdout).trim();
      resolve({ approved: !error && /button returned:Allow/.test(out) && !/gave up:true/.test(out), how: "osascript", stdout: out, stderr: String(stderr).trim(), code: error?.code ?? 0, blockedMs: Date.now() - started });
    });
  });
}

// --- Upgrade checks ---
function checkUpgrade(req, port) {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (req.headers.upgrade?.toLowerCase() !== "websocket") return "not a WebSocket upgrade";
  if (!origin || !ALLOWED_ORIGINS.has(origin)) return `Origin ${origin} not allowed`;
  // DNS-rebinding guard: only the loopback literal or localhost, on our own port.
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}` && host !== `[::1]:${port}`) return `Host ${host} not loopback:${port}`;
  return undefined;
}

// --- Minimal RFC 6455 text framing (client frames are masked) ---
function sendText(socket, text) {
  const payload = Buffer.from(text);
  const header = payload.length < 126 ? Buffer.from([0x81, payload.length]) : Buffer.from([0x81, 126, payload.length >> 8, payload.length & 255]);
  socket.write(Buffer.concat([header, payload]));
}
function closeFrame(socket, code, reason) {
  const body = Buffer.concat([Buffer.from([code >> 8, code & 255]), Buffer.from(reason)]);
  socket.end(Buffer.concat([Buffer.from([0x88, body.length]), body]));
}
function readFrames(buffer, onFrame) {
  let offset = 0;
  while (buffer.length - offset >= 2) {
    const opcode = buffer[offset] & 15;
    let len = buffer[offset + 1] & 127;
    let pos = offset + 2;
    if (len === 126) { if (buffer.length < pos + 2) break; len = buffer.readUInt16BE(pos); pos += 2; }
    else if (len === 127) { if (buffer.length < pos + 8) break; len = Number(buffer.readBigUInt64BE(pos)); pos += 8; }
    if (buffer.length < pos + 4 + len) break;
    const mask = buffer.subarray(pos, pos + 4); pos += 4;
    const data = Buffer.from(buffer.subarray(pos, pos + len)).map((b, i) => b ^ mask[i % 4]);
    onFrame(opcode, Buffer.from(data));
    offset = pos + len;
  }
  return buffer.subarray(offset);
}

const hash = (s) => createHash("sha256").update(s).digest();
function knownSecret(secret) {
  if (typeof secret !== "string") return false;
  const h = hash(secret);
  for (const s of secrets) if (timingSafeEqual(s, h)) return true;
  return false;
}

async function handle(socket, req, port, message) {
  const origin = req.headers.origin;
  switch (message.type) {
    case "hello":
      sendText(socket, JSON.stringify({ type: "helperHello", id: HELPER_ID, instance: instanceId, version: "0.0.0-spike", port, protocol: 1 }));
      return;
    case "pairRequest": {
      log("pairRequest", { origin, port, device: message.device });
      const verdict = await confirmPairing(origin);
      log("confirm", verdict);
      if (!verdict.approved) { sendText(socket, JSON.stringify({ type: "pairDenied", reason: verdict.how })); return; }
      const secret = randomBytes(32).toString("base64url"); // 256 bits, 43 chars
      secrets.add(hash(secret));
      sendText(socket, JSON.stringify({ type: "pairGranted", secret }));
      return;
    }
    case "auth":
      if (knownSecret(message.secret)) { socket.authed = true; sendText(socket, JSON.stringify({ type: "authOk" })); log("authOk", { origin, port }); }
      else { log("authRefused", { origin, port }); closeFrame(socket, 4401, "unknown secret"); }
      return;
    default:
      if (!socket.authed) { closeFrame(socket, 4401, "auth first"); return; }
      sendText(socket, JSON.stringify({ type: "echo", of: message }));
  }
}

function listen(port) {
  const server = createServer((req, res) => { log("http", { url: req.url, origin: req.headers.origin, host: req.headers.host }); res.writeHead(426).end(); });
  server.on("upgrade", (req, socket) => {
    const problem = checkUpgrade(req, port);
    log(problem ? "upgradeRefused" : "upgradeAccepted", { port, origin: req.headers.origin, host: req.headers.host, ua: req.headers["user-agent"], reason: problem });
    if (problem) { socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"); return; }
    const accept = createHash("sha1").update(req.headers["sec-websocket-key"] + GUID).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    let pending = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      pending = readFrames(Buffer.concat([pending, chunk]), (opcode, data) => {
        if (opcode === 8) { socket.end(); return; }
        if (opcode !== 1) return;
        let message; try { message = JSON.parse(String(data)); } catch { closeFrame(socket, 1007, "json"); return; }
        void handle(socket, req, port, message);
      });
    });
    socket.on("error", () => undefined);
  });
  return new Promise((resolve) => {
    server.once("error", (error) => resolve({ error: error.code }));
    server.listen(port, "127.0.0.1", () => resolve({ server }));
  });
}

for (const port of PORTS.slice(SKIP)) {
  const result = await listen(port);
  if (result.server) { log("listening", { port, instance: instanceId, confirm: CONFIRM }); break; }
  log("portBusy", { port, error: result.error });
}
