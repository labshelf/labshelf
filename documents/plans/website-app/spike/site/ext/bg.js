// Spike 1.2 background (Chrome service worker / Firefox event page). Throwaway.
// Captures are written to an IndexedDB inbox first, then pushed to every open site tab; the site acks by id and
// only then is the item deleted, so a capture is never lost when no tab is open or the worker stops mid-way.
const bx = globalThis.browser ?? globalThis.chrome;
const log = (...a) => console.log("[bg]", ...a);

function siteOrigin(url) {
  try {
    const u = new URL(url);
    if (u.protocol === "https:" && u.hostname === "labshelf.org" && u.pathname.startsWith("/app/")) return true;
    return u.protocol === "http:" && u.hostname === "localhost";
  } catch { return false; }
}

let dbp;
function db() {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open("spike-inbox", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("captures", { keyPath: "id" });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction("captures", mode);
    const out = fn(t.objectStore("captures"));
    t.oncomplete = () => res(out?.result ?? out);
    t.onerror = () => rej(t.error);
  });
}
const inboxAll = () => tx("readonly", (s) => s.getAll());
const inboxPut = (item) => tx("readwrite", (s) => { s.put(item); });
const inboxDelete = (ids) => tx("readwrite", (s) => { for (const id of ids) s.delete(id); });

// First try (kept for the record): tabs.query({ url: SITE_TABS }) found 0 tabs in Chrome 158 with the site tab open,
// because content-script matches do not let the extension read tab URLs (that needs "tabs" or host_permissions).
// So the app tabs register themselves on hello; their ids live in storage.session, which outlives a stopped worker.
const appTabs = async () => (await bx.storage.session.get("appTabs")).appTabs ?? [];
async function rememberTab(id) { const t = await appTabs(); if (!t.includes(id)) await bx.storage.session.set({ appTabs: [...t, id] }); }
async function deliver(item) {
  const tabs = await appTabs();
  const alive = [];
  let delivered = 0;
  for (const id of tabs) {
    try { await bx.tabs.sendMessage(id, { type: "capture", item }); delivered++; alive.push(id); } catch (err) { log("sendMessage failed, forgetting tab", id, String(err)); }
  }
  if (alive.length !== tabs.length) await bx.storage.session.set({ appTabs: alive });
  return { tabsKnown: tabs.length, delivered };
}

async function offscreenProbe(frameUrl) {
  if (!bx.offscreen) return { ok: false, error: "no chrome.offscreen API" };
  if (!(await bx.offscreen.hasDocument?.())) {
    await bx.offscreen.createDocument({ url: "offscreen.html", reasons: ["IFRAME_SCRIPTING"], justification: "spike: site iframe storage probe" });
  }
  return bx.runtime.sendMessage({ type: "offscreen.probe", frameUrl });
}

async function badgeLookup(dois) {
  const t0 = performance.now();
  const { index } = await bx.storage.local.get("index");
  const t1 = performance.now();
  const set = new Set(index?.dois ?? []);
  const t2 = performance.now();
  const hits = dois.map((d) => set.has(d));
  return { hits, loadMs: +(t1 - t0).toFixed(2), buildMs: +(t2 - t1).toFixed(2), lookupMs: +(performance.now() - t2).toFixed(3), size: set.size };
}

async function handle(msg, sender) {
  const fromExtension = sender.url?.startsWith(bx.runtime.getURL(""));
  const fromSite = !fromExtension && sender.tab && siteOrigin(sender.url);
  if (fromExtension) {
    switch (msg.type) {
      case "capture": {
        const item = { id: crypto.randomUUID(), at: Date.now(), paper: msg.paper };
        await inboxPut(item);
        const r = await deliver(item);
        log("capture queued", item.id, JSON.stringify(r));
        return { queued: item.id, ...r };
      }
      case "inbox.count": return { count: (await inboxAll()).length };
      case "offscreen.test": return offscreenProbe(msg.frameUrl);
      case "badge.lookup": return badgeLookup(msg.dois);
      case "offscreen.probe": return undefined; // for the offscreen document
    }
  }
  if (fromSite) {
    switch (msg.type) {
      // TEST ONLY (Firefox driver: WebDriver BiDi may not navigate to moz-extension:// pages): the background captures by itself.
      case "test.capture": return handle({ type: "capture", paper: msg.paper }, { url: bx.runtime.getURL("capture.html") });
      case "test.inboxCount": return { count: (await inboxAll()).length };
      case "site.hello": {
        await rememberTab(sender.tab.id);
        const items = await inboxAll();
        log("site hello from tab", sender.tab.id, "draining", items.length);
        return { items };
      }
      case "site.ack": await inboxDelete(msg.ids); log("acked", msg.ids.length); return { ok: true };
      case "site.index": {
        const t0 = performance.now();
        await bx.storage.local.set({ index: msg.index });
        const ms = performance.now() - t0;
        log("index stored", msg.index.dois.length, "dois in", ms.toFixed(1), "ms");
        return { ok: true, storeMs: +ms.toFixed(1) };
      }
    }
  }
  log("refused", msg?.type, sender.url);
  return { ok: false, error: "refused" };
}

bx.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type === "offscreen.probe") return false;
  handle(msg, sender).then(reply, (err) => reply({ ok: false, error: String(err) }));
  return true;
});
log("started", navigator.userAgent);
// TEST ONLY: one capture made while no site tab is open, at first start of the background.
bx.storage.local.get("seeded").then(async ({ seeded }) => {
  if (seeded) return;
  await bx.storage.local.set({ seeded: true });
  await handle({ type: "capture", paper: { title: "StartupInbox" } }, { url: bx.runtime.getURL("capture.html") });
});
