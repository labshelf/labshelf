// Spike 1.2 test page: bridge client, index push, OPFS trial + move, picked-folder handle persistence. Throwaway.
import { HandleFs } from "./handleFs.js";
import { MemoryFs, seedTrial } from "./memoryFs.js";
import { countPapers, moveToFolder } from "./moveToFolder.bundle.js";

const out = document.getElementById("out");
const say = (...a) => { console.log("[page]", ...a); out.textContent += a.map((x) => typeof x === "string" ? x : JSON.stringify(x)).join(" ") + "\n"; };
const logger = { log: async (l, m, msg, d) => say(`[${l}] ${m}: ${msg}`, d ?? ""), error: async (m, e, d) => say(`[ERROR] ${m}: ${e?.message ?? e}`, d ?? "") };

// ---------- IndexedDB helpers (the site's own store)
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("spike-site", 2);
    r.onupgradeneeded = () => { for (const s of ["kv", "captures"]) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function kv(store, mode, fn) {
  const d = await idb();
  return new Promise((res, rej) => { const t = d.transaction(store, mode); const r = fn(t.objectStore(store)); t.oncomplete = () => res(r?.result); t.onerror = () => rej(t.error); });
}

// ---------- bridge
const nonce = crypto.randomUUID();
let seq = 0;
const waiting = new Map();
const captures = [];
const toExt = (m) => { const s = ++seq; window.postMessage({ ns: "labshelf", dir: "toExt", nonce, seq: s, ...m }, location.origin); return s; };
window.addEventListener("message", async (e) => {
  if (e.source !== window || e.origin !== location.origin) return;
  const d = e.data;
  if (d?.ns !== "labshelf" || d.dir !== "toPage") return;
  if (d.nonce !== nonce) { say("dropped toPage message with a wrong nonce"); return; }
  if (d.reply && waiting.has(d.reply)) { waiting.get(d.reply)(d); waiting.delete(d.reply); }
  if (d.type === "capture") {
    const dup = captures.some((c) => c.id === d.item.id);
    if (!dup) { captures.push({ ...d.item, from: d.from, receivedAt: Date.now() }); await kv("captures", "readwrite", (s) => s.put(d.item, d.item.id)); }
    toExt({ type: "ack", ids: [d.item.id] });
    say("capture", d.from, d.item.paper.title, dup ? "(duplicate, acked again)" : "");
  }
});
const ask = (m, timeout = 3000) => new Promise((res) => { const s = toExt(m); waiting.set(s, res); setTimeout(() => { if (waiting.delete(s)) res({ timeout: true }); }, timeout); });

async function bridgeConnect() {
  const t0 = performance.now();
  const r = await ask({ type: "hello" }, 2000);
  return r.timeout ? { ready: false, note: "no content script answered in 2 s (extension absent)" } : { ready: true, version: r.version, ms: +(performance.now() - t0).toFixed(1) };
}

// ---------- index push for the badge
function syntheticIndex(n) {
  const words = "neural network protein folding graph attention transformer causal inference bayesian optimization single cell sequencing climate model reinforcement learning sparse".split(" ");
  const dois = [], arxiv = [], titles = [];
  let x = 12345; const rnd = () => (x = (x * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  for (let i = 0; i < n; i++) {
    dois.push(`10.${1000 + Math.floor(rnd() * 9000)}/${Math.floor(rnd() * 1e9).toString(36)}.${i}`);
    if (rnd() < 0.3) arxiv.push(`${2000 + Math.floor(rnd() * 600)}.${String(Math.floor(rnd() * 99999)).padStart(5, "0")}`);
    const len = 8 + Math.floor(rnd() * 8);
    titles.push(Array.from({ length: len }, () => words[Math.floor(rnd() * words.length)]).join(" ") + ` ${i}`);
  }
  return { v: 1, dois, arxiv, titles };
}
async function gzipSize(text) {
  const s = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return (await new Response(s).arrayBuffer()).byteLength;
}
async function hashKeys(keys) {
  const out = [];
  for (const k of keys) { const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(k))); out.push(btoa(String.fromCharCode(...h.slice(0, 8))).slice(0, 11)); }
  return out;
}
async function pushIndex(n = 5000) {
  const t0 = performance.now();
  const index = syntheticIndex(n);
  const json = JSON.stringify(index);
  const tBuild = performance.now() - t0;
  const hashed = JSON.stringify({ v: 1, keys: await hashKeys([...index.dois, ...index.arxiv, ...index.titles]) });
  const t1 = performance.now();
  const r = await ask({ type: "index", index }, 10000);
  return {
    papers: n, keys: index.dois.length + index.arxiv.length + index.titles.length,
    jsonBytes: json.length, gzipBytes: await gzipSize(json), hashed64Bytes: hashed.length, hashedGzipBytes: await gzipSize(hashed),
    buildMs: +tBuild.toFixed(1), roundTripMs: +(performance.now() - t1).toFixed(1), bgStoreMs: r.storeMs, timeout: r.timeout ?? false,
  };
}

// ---------- storage marks for the offscreen-iframe partition test
async function setMarks(value) {
  localStorage.setItem("spike-mark", value);
  await kv("kv", "readwrite", (s) => s.put(value, "mark"));
  const root = await navigator.storage.getDirectory();
  const w = await (await root.getFileHandle("mark.txt", { create: true })).createWritable();
  await w.write(value); await w.close();
  return true;
}
// frame.html reads the IDB "kv" store of the same database (version 1 there would fail on v2: open without version)

// ---------- OPFS
async function opfsProbe() {
  const r = {};
  r.isSecureContext = isSecureContext;
  r.estimate = await navigator.storage.estimate();
  r.persistedBefore = await navigator.storage.persisted();
  r.persist = await Promise.race([navigator.storage.persist(), new Promise((res) => setTimeout(() => res("no answer in 3 s (prompt?)"), 3000))]);
  const root = await navigator.storage.getDirectory();
  const fh = await root.getFileHandle("probe.txt", { create: true });
  r.mainThread = { createWritable: typeof fh.createWritable === "function", createSyncAccessHandle: typeof fh.createSyncAccessHandle === "function" };
  try { const w = await fh.createWritable(); await w.write("hello"); await w.close(); r.mainThread.createWritableWorks = (await (await fh.getFile()).text()) === "hello"; } catch (err) { r.mainThread.createWritableWorks = `${err.name}: ${err.message}`; }
  await root.removeEntry("probe.txt");
  r.worker = await new Promise((res) => { const w = new Worker("worker.js"); w.onmessage = (e) => { res(e.data); w.terminate(); }; w.onerror = (e) => res({ error: e.message }); w.postMessage("go"); });
  r.surface = {
    showDirectoryPicker: typeof window.showDirectoryPicker, showSaveFilePicker: typeof window.showSaveFilePicker,
    queryPermission: typeof globalThis.FileSystemHandle?.prototype.queryPermission,
    requestPermission: typeof globalThis.FileSystemHandle?.prototype.requestPermission,
    getAsFileSystemHandle: typeof globalThis.DataTransferItem?.prototype.getAsFileSystemHandle,
    removeEntryRecursive: typeof globalThis.FileSystemDirectoryHandle?.prototype.removeEntry,
    move: typeof globalThis.FileSystemHandle?.prototype.move,
    storageBuckets: typeof navigator.storageBuckets,
  };
  return r;
}

async function opfsMove(target, { pdfBytes = 1024 * 1024 } = {}) {
  const root = await navigator.storage.getDirectory();
  for (const n of ["trial", "picked-standin"]) await root.removeEntry(n, { recursive: true }).catch(() => {});
  const from = new HandleFs(await root.getDirectoryHandle("trial", { create: true }));
  await seedTrial(from, { papers: 4, pdfBytes });
  const usageSeeded = (await navigator.storage.estimate()).usage;
  let to;
  if (target === "helper") to = new MemoryFs();
  else if (target === "picked") to = new HandleFs(await root.getDirectoryHandle("picked-standin", { create: true }));
  else if (target === "storedHandle") { const h = await kv("kv", "readonly", (s) => s.get("picked")); if (!h) throw new Error("no stored handle"); to = new HandleFs(h); }
  const t0 = performance.now();
  const result = await moveToFolder({ from, to, logger });
  return {
    target, result, ms: +(performance.now() - t0).toFixed(1), usageSeeded,
    sourcePapersLeft: await countPapers(from), targetPapers: await countPapers(to),
    sourceTopLevelLeft: await from.listDir(""), sourcePapersDirLeft: await from.listDir("papers"),
  };
}

// ---------- picked folder handle persistence
async function storeHandle(h) { await kv("kv", "readwrite", (s) => s.put(h, "picked")); }
async function storedHandleState() {
  const h = await kv("kv", "readonly", (s) => s.get("picked"));
  if (!h) return { stored: false };
  const r = { stored: true, kind: h.kind, name: h.name };
  r.read = await h.queryPermission?.({ mode: "read" });
  r.readwrite = await h.queryPermission?.({ mode: "readwrite" });
  try { const names = []; for await (const n of h.keys()) names.push(n); r.list = names.slice(0, 5); } catch (err) { r.list = `${err.name}: ${err.message}`; }
  return r;
}
document.getElementById("drop").addEventListener("dragover", (e) => e.preventDefault());
document.getElementById("drop").addEventListener("drop", async (e) => {
  e.preventDefault();
  const item = [...e.dataTransfer.items][0];
  window.spike.dropped = { types: [...e.dataTransfer.types], kind: item?.kind };
  try {
    const h = await item.getAsFileSystemHandle();
    await storeHandle(h);
    window.spike.dropped.handle = await storedHandleState();
  } catch (err) { window.spike.dropped.error = `${err.name}: ${err.message}`; }
  say("dropped", window.spike.dropped);
});
document.getElementById("pick").addEventListener("click", async () => {
  try { const h = await showDirectoryPicker({ mode: "readwrite" }); await storeHandle(h); say("picked", await storedHandleState()); } catch (err) { say("pick failed", `${err.name}: ${err.message}`); }
});
document.getElementById("ask").addEventListener("click", async () => {
  const h = await kv("kv", "readonly", (s) => s.get("picked"));
  try { window.spike.asked = await h.requestPermission({ mode: "readwrite" }); } catch (err) { window.spike.asked = `${err.name}: ${err.message}`; }
  say("requestPermission readwrite ->", window.spike.asked);
});

window.spike = { testCapture: (title) => ask({ type: "test.capture", paper: { title } }), testInboxCount: () => ask({ type: "test.inboxCount" }), bridgeConnect, pushIndex, setMarks, opfsProbe, opfsMove, storedHandleState, captures, ua: navigator.userAgent };
say("page loaded", location.href);
