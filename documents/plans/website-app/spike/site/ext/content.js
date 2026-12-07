// Spike 1.2 site content script (top frame of the site only). Relays between the page (window.postMessage, same
// origin, nonce chosen by the page at handshake) and the background (runtime messages). Throwaway.
const bx = globalThis.browser ?? globalThis.chrome;
let nonce;
const log = (...a) => console.log("[cs]", ...a);
const toPage = (m) => window.postMessage({ ns: "labshelf", dir: "toPage", nonce, ...m }, location.origin);
const send = (m) => bx.runtime.sendMessage(m);

window.addEventListener("message", async (e) => {
  if (e.source !== window || e.origin !== location.origin) return;
  const d = e.data;
  if (d?.ns !== "labshelf" || d.dir !== "toExt") return;
  if (d.type === "hello") {
    nonce = d.nonce;
    toPage({ type: "ready", version: bx.runtime.getManifest().version, reply: d.seq });
    const { items } = await send({ type: "site.hello" });
    log("draining", items.length, "inbox items");
    for (const item of items) toPage({ type: "capture", item, from: "inbox" });
    return;
  }
  if (!nonce || d.nonce !== nonce) { log("dropped message with a wrong nonce", d.type); return; }
  if (d.type === "test.capture" || d.type === "test.inboxCount") { toPage({ reply: d.seq, type: "testReply", ...(await send({ type: d.type, paper: d.paper })) }); return; }
  if (d.type === "ack") { await send({ type: "site.ack", ids: d.ids }); return; }
  if (d.type === "index") {
    const r = await send({ type: "site.index", index: d.index });
    toPage({ type: "indexStored", reply: d.seq, ...r });
  }
});

bx.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== "capture") return;
  if (!nonce) { log("capture arrived before the page said hello; it stays in the inbox"); return; }
  toPage({ type: "capture", item: msg.item, from: "live" });
});
log("content script loaded at", location.href);
