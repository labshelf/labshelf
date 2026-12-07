// Spike 1.2: drives headless Firefox over WebDriver BiDi; temporary install of ext/ via webExtension.install.
// Writes logs/firefox.log (console) and logs/firefox.json (results). Throwaway.
import { spawn } from "node:child_process";
import { appendFile, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
const here = import.meta.dirname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = join(here, ".profiles", "firefox");
const logFile = join(here, "logs", "firefox.log");
const UUID = "5b1c0e4e-1f2a-4d3b-9c8e-000000000012";
await rm(profile, { recursive: true, force: true }); await rm(logFile, { force: true }); await mkdir(profile, { recursive: true });
// Fixed moz-extension UUID so the driver can open the extension's capture page.
await writeFile(join(profile, "user.js"), `user_pref("extensions.webextensions.uuids", ${JSON.stringify(JSON.stringify({ "spike-bridge@labshelf.test": UUID }))});\n`);
const proc = spawn("/Applications/Firefox Developer Edition.app/Contents/MacOS/firefox", ["--headless", "--remote-debugging-port=9333", "--profile", profile, "--no-remote"], { stdio: "ignore" });
const results = {};
let ws;
for (let i = 0; i < 50 && !ws; i++) { await sleep(300); try { const w = new WebSocket("ws://127.0.0.1:9333/session"); await new Promise((res, rej) => { w.onopen = res; w.onerror = rej; }); ws = w; } catch {} }
let id = 0; const pending = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.type === "error" ? p.rej(new Error(`${m.error}: ${m.message}`)) : p.res(m.result); return; }
  if (m.method === "log.entryAdded") void appendFile(logFile, `${new Date().toISOString()} [${m.params.source?.context?.slice(0, 6) ?? "?"}] ${m.params.level}: ${m.params.text}\n`);
};
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const step = async (name, fn) => { try { results[name] = await fn(); } catch (err) { results[name] = { error: String(err) }; } await appendFile(logFile, `${new Date().toISOString()} [driver] ${name}: ${JSON.stringify(results[name])}\n`); };
const evaluate = async (context, expression) => { const r = await send("script.evaluate", { expression, target: { context }, awaitPromise: true, resultOwnership: "none", serializationOptions: { maxObjectDepth: 6 } }); return r.type === "exception" ? { error: r.exceptionDetails.text } : unwrap(r.result); };
function unwrap(v) {
  if (!v || typeof v !== "object") return v;
  if (v.type === "array") return v.value.map(unwrap);
  if (v.type === "object") return Object.fromEntries(v.value.map(([k, x]) => [typeof k === "string" ? k : unwrap(k), unwrap(x)]));
  if ("value" in v) return v.value;
  return v.type;
}
const open = async (url) => { const { context } = await send("browsingContext.create", { type: "tab" }); await send("browsingContext.navigate", { context, url, wait: "complete" }); await sleep(800); return context; };
try {
  results.session = (await send("session.new", { capabilities: {} })).capabilities;
  await send("session.subscribe", { events: ["log.entryAdded"] });
  results.install = await send("webExtension.install", { extensionData: { type: "path", path: join(here, "ext") } });
  await sleep(1000);
  const ext = (m) => `browser.runtime.sendMessage(${JSON.stringify(m)})`;
  const capturePage = (t) => `moz-extension://${UUID}/capture.html?title=${t}`;
  await step("a1_captureWithNoTab", async () => { const c = await open(capturePage("Inbox1")); await sleep(500); const r = await evaluate(c, "globalThis.__result"); await send("browsingContext.close", { context: c }); return r; });
  // Navigation to moz-extension:// is refused over BiDi; the background seeds one "StartupInbox" capture at first start instead.
  const page = await open("http://localhost:8780/app/");
  await step("a3_handshake", () => evaluate(page, "spike.bridgeConnect()"));
  await sleep(800);
  await step("a4_drainedCaptures", () => evaluate(page, "spike.captures.map(c => c.paper.title + ' (' + c.from + ')')"));
  await step("a6_liveCapture", async () => { const r = await evaluate(page, "spike.testCapture('Live1').then(JSON.stringify)"); await sleep(500); return { r, inboxAfter: await evaluate(page, "spike.testInboxCount().then(r => r.count)") }; });
  await sleep(500);
  await step("a7_pageCapturesAfterLive", () => evaluate(page, "spike.captures.map(c => c.paper.title + ' (' + c.from + ')')"));
  await step("a11_wrongNonce", async () => { await evaluate(page, `window.postMessage({ns:"labshelf",dir:"toExt",nonce:"forged",type:"index",index:{dois:["x"]}}, location.origin); new Promise(r => setTimeout(r, 300))`); return "see [cs] lines"; });
  await step("b1_indexPush5000", () => evaluate(page, "spike.pushIndex(5000).then(JSON.stringify)"));
  await step("a13_offscreen", async () => { const c = await open(capturePage("probe")); const r = await evaluate(c, `${ext({ type: "offscreen.test", frameUrl: "http://localhost:8780/app/frame.html" })}.then(JSON.stringify)`); return r; });
  await step("d1_opfsProbe", () => evaluate(page, "spike.opfsProbe().then(JSON.stringify)"));
  await step("d2_moveToPickedStandIn", () => evaluate(page, "spike.opfsMove('picked').then(JSON.stringify)"));
  await step("d3_moveToFakeHelper", () => evaluate(page, "spike.opfsMove('helper').then(JSON.stringify)"));
} catch (err) { results.fatal = String(err); }
finally {
  await writeFile(join(here, "logs", "firefox.json"), JSON.stringify(results, null, 2));
  try { await send("browser.close"); } catch {}
  await sleep(1000); proc.kill();
}
console.log(JSON.stringify({ fatal: results.fatal ?? null }));
process.exit(0);
