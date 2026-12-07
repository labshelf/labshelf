// Spike 1.2: drives Chrome over CDP. Usage: node chrome-run.mjs <main|restart> [extra chrome flag...]
// Writes logs/chrome-<phase>.log (console of page, content script, background) and logs/chrome-<phase>.json (results).
import { writeFile, rm, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { launchChromePipe, sleep } from "./cdp.mjs";

const here = import.meta.dirname;
const phase = process.argv[2] ?? "main";
const extra = process.argv.slice(3);
const profile = join(here, ".profiles", "chrome");
const logFile = join(here, "logs", `chrome-${phase}.log`);
const SITE = "http://localhost:8780/app/";
await rm(logFile, { force: true });
if (phase === "main") await rm(profile, { recursive: true, force: true });
await mkdir(profile, { recursive: true });
const results = { phase, flags: extra };
const args = [
  "--headless=new",
  "--host-resolver-rules=MAP labshelf.org 127.0.0.1:8743", "--ignore-certificate-errors", ...extra,
];
const cdp = await launchChromePipe({ profile, args, logFile });
const step = async (name, fn) => { try { results[name] = await fn(); } catch (err) { results[name] = { error: String(err) }; } await cdp.note(`${name}: ${JSON.stringify(results[name])}`); };
try {
  results.version = await cdp.send("Browser.getVersion");
  // --load-extension (even with --disable-features=DisableLoadExtensionCommandLineSwitch) was ignored by Chrome 158: load over the pipe.
  // After a restart its worker was not among the targets, so it is loaded again (same path, same id, same storage).
  results.loadUnpacked = await cdp.send("Extensions.loadUnpacked", { path: join(here, "ext") }).catch((e) => ({ error: String(e) }));
  await sleep(1500);
  const targets = (await cdp.send("Target.getTargets")).targetInfos;
  const sw = targets.find((t) => t.type === "service_worker" && t.url.endsWith("/bg.js"));
  results.extensionLoaded = Boolean(sw);
  if (!sw) throw new Error(`extension not loaded; targets: ${targets.map((t) => `${t.type} ${t.url}`).join(", ")}`);
  const extId = new URL(sw.url).host;
  results.extensionId = extId;
  await cdp.attach(sw.targetId, "bg");
  const ext = await cdp.open(`chrome-extension://${extId}/capture.html?title=probe-ext-page`, "ext-page");
  const extSend = (m) => ext.evaluate(`chrome.runtime.sendMessage(${JSON.stringify(m)})`);

  if (phase === "main") {
    await step("a1_captureWithNoTab", async () => { const c = await cdp.open(`chrome-extension://${extId}/capture.html?title=Inbox1`, "capture"); const r = await c.evaluate("globalThis.__result"); await c.close(); return r; });
    // the probe-ext-page capture above also went to the inbox: count is 2
    await step("a2_inboxBeforeSiteOpens", () => extSend({ type: "inbox.count" }));
    const page = await cdp.open(SITE, "page");
    await step("a3_handshake", () => page.evaluate("spike.bridgeConnect()"));
    await sleep(800);
    await step("a4_drainedCaptures", () => page.evaluate("spike.captures.map(c => ({title: c.paper.title, from: c.from}))"));
    await step("a5_inboxAfterDrain", () => extSend({ type: "inbox.count" }));
    await step("a6_liveCapture", async () => { const c = await cdp.open(`chrome-extension://${extId}/capture.html?title=Live1`, "capture"); const r = await c.evaluate("globalThis.__result"); await c.close(); return r; });
    await sleep(500);
    await step("a7_pageCapturesAfterLive", () => page.evaluate("spike.captures.map(c => ({title: c.paper.title, from: c.from}))"));
    await step("a8_inboxAfterLiveAck", () => extSend({ type: "inbox.count" }));
    await step("a9_stopWorkers", async () => { await page.send("ServiceWorker.enable"); await page.send("ServiceWorker.stopAllWorkers"); await sleep(1000); const t = (await cdp.send("Target.getTargets")).targetInfos; return { swTargetsAfterStop: t.filter((x) => x.type === "service_worker").length }; });
    await step("a10_captureAfterWorkerStopped", async () => { const c = await cdp.open(`chrome-extension://${extId}/capture.html?title=AfterStop`, "capture"); const r = await c.evaluate("globalThis.__result"); await c.close(); await sleep(500); return { r, page: await page.evaluate("spike.captures.map(c => c.paper.title)") }; });
    await step("a11_wrongNonce", async () => { await page.evaluate(`window.postMessage({ns:"labshelf",dir:"toExt",nonce:"forged",type:"index",index:{dois:["x"]}}, location.origin); new Promise(r => setTimeout(r, 300))`); return "see [cs] lines in the log"; });
    await step("b1_indexPush5000", () => page.evaluate("spike.pushIndex(5000)"));
    await step("b2_indexPush20000", () => page.evaluate("spike.pushIndex(20000)"));
    await step("b1_badgeLookup", () => extSend({ type: "badge.lookup", dois: ["10.0/none", "10.1/abc"] }));
    await step("a12_setMarksInTab", () => page.evaluate(`spike.setMarks("tab-mark-${Date.now()}")`));
    await step("a13_offscreenIframe", () => extSend({ type: "offscreen.test", frameUrl: "http://localhost:8780/app/frame.html" }));
    await step("d1_opfsProbe", () => page.evaluate("spike.opfsProbe()"));
    await step("d2_moveToPickedStandIn", () => page.evaluate("spike.opfsMove('picked')"));
    await step("d3_moveToFakeHelper", () => page.evaluate("spike.opfsMove('helper')"));
    await step("c1_dropFolder", async () => {
      const folder = join(here, ".profiles", "picked-folder");
      await mkdir(folder, { recursive: true }); await writeFile(join(folder, "hello.txt"), "hi");
      const box = await page.evaluate("(() => { const r = document.getElementById('drop').getBoundingClientRect(); return {x: r.x + 50, y: r.y + 50}; })()");
      const data = { items: [], files: [folder], dragOperationsMask: 1 };
      for (const type of ["dragEnter", "dragOver", "drop"]) await page.send("Input.dispatchDragEvent", { type, x: box.x, y: box.y, data });
      await sleep(800);
      return page.evaluate("spike.dropped ?? null");
    });
    await step("c2_askReadwriteByClick", async () => {
      const box = await page.evaluate("(() => { const r = document.getElementById('ask').getBoundingClientRect(); return {x: r.x + 5, y: r.y + 5}; })()");
      for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
      await sleep(2000);
      return { asked: await page.evaluate("spike.asked ?? 'no answer (prompt pending?)'"), state: await page.evaluate("spike.storedHandleState()") };
    });
    await step("c3_pickerByClick", async () => {
      const box = await page.evaluate("(() => { const r = document.getElementById('pick').getBoundingClientRect(); return {x: r.x + 5, y: r.y + 5}; })()");
      await page.send("Page.setInterceptFileChooserDialog", { enabled: true }).catch((e) => cdp.note(`intercept: ${e}`));
      let chooser; cdp.listeners.push((m) => { if (m.method === "Page.fileChooserOpened") chooser = m.params; });
      for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
      await sleep(1500);
      return { fileChooserOpenedEvent: chooser ?? null, pageOut: await page.evaluate("document.getElementById('out').textContent.split('\\n').filter(l => l.startsWith('pick')).join(' | ')") };
    });
    await step("a14_httpsLabshelfOrigin", async () => { const p = await cdp.open("https://labshelf.org/app/", "page-labshelf"); const r = { href: await p.evaluate("location.href"), bridge: await p.evaluate("spike.bridgeConnect()"), secure: await p.evaluate("isSecureContext") }; await p.close(); return r; });
    await step("a15_nonAppPathNotMatched", async () => { const p = await cdp.open("https://labshelf.org/other", "page-nonapp"); await sleep(500); const r = await p.evaluate("location.href"); await p.close(); return { href: r, note: "no [cs] line for this tab in the log means the content script did not match" }; });
  } else {
    const page = await cdp.open(SITE, "page");
    await step("c4_storedHandleAfterRestart", () => page.evaluate("spike.storedHandleState()"));
    await step("d4_opfsAfterRestart", () => page.evaluate("(async () => { const r = await navigator.storage.getDirectory(); const n = []; for await (const k of r.keys()) n.push(k); return { entries: n, persisted: await navigator.storage.persisted(), estimate: await navigator.storage.estimate() }; })()"));
    await step("a16_inboxAfterRestart", () => extSend({ type: "inbox.count" }));
    await step("d5_clearOriginStorage", async () => { await cdp.send("Storage.clearDataForOrigin", { origin: "http://localhost:8780", storageTypes: "all" }); return page.evaluate("(async () => { const r = await navigator.storage.getDirectory(); const n = []; for await (const k of r.keys()) n.push(k); return { opfsEntriesAfterClear: n, handleAfterClear: await spike.storedHandleState(), localStorageMark: localStorage.getItem(\"spike-mark\") }; })()"); });
  }
} catch (err) {
  results.fatal = String(err);
} finally {
  await writeFile(join(here, "logs", `chrome-${phase}.json`), JSON.stringify(results, null, 2));
  try { await cdp.send("Browser.close"); } catch {}
  await sleep(1000);
  cdp.proc.kill();
  cdp.close();
}
console.log(JSON.stringify({ phase, fatal: results.fatal ?? null, extensionLoaded: results.extensionLoaded }));
