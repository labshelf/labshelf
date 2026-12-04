// Smoke test of the local relay: starts it on a free port, claims a share with the owner secret, gets tickets the way the
// client does, connects two sockets, forwards a binary frame from one to the other and sees the peer leave.
// Run: `node scripts/dev/localRelay.smoke.mjs`; exits 1 on the first failed step.
import { randomBytes } from "node:crypto";
import { loadRelayCode, startLocalRelay } from "./localRelay.mjs";

const TIMEOUT_MS = 5000;
const ownerSecret = "local-relay-smoke-secret";

function check(condition, message) {
  if (!condition) { throw new Error(`smoke: ${message}`); }
}

/** A client socket that queues decoded server messages and waits for the next one of a type. */
function openClient(url, code) {
  const socket = new WebSocket(url);
  socket.binaryType = "arraybuffer";
  const queue = [];
  const waiters = [];
  socket.onmessage = (event) => {
    const decoded = code.decodeServerMessage(new Uint8Array(event.data));
    check(decoded.ok, `undecodable server message: ${decoded.error}`);
    queue.push(decoded.message);
    for (const waiter of waiters.splice(0)) { waiter(); }
  };
  const next = (type) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`smoke: no "${type}" message within ${TIMEOUT_MS} ms`)), TIMEOUT_MS);
    const look = () => {
      const index = queue.findIndex((message) => message.type === type);
      if (index === -1) { waiters.push(look); return; }
      clearTimeout(timer);
      resolve(queue.splice(index, 1)[0]);
    };
    look();
  });
  const opened = new Promise((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = () => reject(new Error(`smoke: socket to ${url.split("?")[0]} failed to open`));
  });
  return { socket, next, opened };
}

const code = await loadRelayCode();
const relay = await startLocalRelay({ port: 0, ownerSecret, log: (line) => console.log(`  ${line}`) });
try {
  const version = await (await fetch(`${relay.url}${code.RELAY_PATH.version}`)).json();
  check(typeof version.worker === "string" && typeof version.v === "string", `unexpected /version answer ${JSON.stringify(version)}`);
  console.log(`ok /version: worker ${version.worker}, migration ${version.migrationTag}`);

  const shareId = randomBytes(16).toString("hex");
  const relayToken = randomBytes(32).toString("base64url");
  await code.addRelayShare({ relayUrl: relay.url, ownerSecret, shareId, relayToken });
  console.log("ok claim");

  const wrongSecret = await fetch(`${relay.url}${code.RELAY_PATH.claim}`, { method: "POST", headers: { authorization: "Bearer wrong" }, body: "{}" });
  check(wrongSecret.status >= 400, `a claim with a wrong secret answered ${wrongSecret.status}`);

  const socketUrl = async () => {
    const { ticket } = await code.fetchTicket({ relayUrl: relay.url, shareId, relayToken });
    return `${relay.url.replace(/^http/, "ws")}/project/${shareId}?ticket=${encodeURIComponent(ticket)}`;
  };
  const first = openClient(await socketUrl(), code);
  await first.opened;
  const firstPeers = await first.next("peers");
  check(firstPeers.ids.length === 0, `first client saw peers ${JSON.stringify(firstPeers.ids)}`);

  const second = openClient(await socketUrl(), code);
  await second.opened;
  const secondPeers = await second.next("peers");
  const joined = await first.next("joined");
  check(secondPeers.ids.length === 1, `second client saw peers ${JSON.stringify(secondPeers.ids)}`);
  console.log(`ok joined: peer ${joined.id}`);

  const frame = new Uint8Array(randomBytes(64));
  second.socket.send(code.encodeRelayMessage({ type: "forward", to: 0, frame }));
  const forwarded = await first.next("forwarded");
  check(forwarded.from === joined.id, `forwarded from ${forwarded.from}, expected ${joined.id}`);
  check(Buffer.from(forwarded.frame).equals(Buffer.from(frame)), "forwarded frame differs from the sent one");
  console.log("ok binary frame forwarded");

  const badTicket = openClient(`${relay.url.replace(/^http/, "ws")}/project/${shareId}?ticket=nope`, code);
  const refused = await badTicket.opened.then(() => false, () => true);
  check(refused, "a socket with a bad ticket was accepted");
  console.log("ok bad ticket refused");

  second.socket.close();
  const left = await first.next("left");
  check(left.id === joined.id, `left ${left.id}, expected ${joined.id}`);
  console.log(`ok left: peer ${left.id}`);
  first.socket.close();
  console.log("smoke: passed");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await relay.close();
}
