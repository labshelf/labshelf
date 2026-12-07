// SPIKE (throwaway): launches Chrome with a fresh profile, maps labshelf.org to the local site, opens the page over CDP
// and writes every console message, log entry and DevTools issue to evidence/chrome-<name>.log.
// Usage: node drive-chrome.mjs <name> [--headed] [--public] [--perm granted|denied|prompt] [--profile dir] [--query q] [--shot]
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const name = process.argv[2];
const has = (f) => process.argv.includes(f);
const arg = (f, d) => { const i = process.argv.indexOf(f); return i > 0 ? process.argv[i + 1] : d; };
const profile = here + "profiles/" + arg("--profile", "chrome-" + name);
const logFile = `${here}evidence/chrome-${name}.log`;
writeFileSync(logFile, "");
const log = (o) => { const l = JSON.stringify(o); console.log(l); appendFileSync(logFile, l + "\n"); };
if (!has("--keep")) rmSync(profile, { recursive: true, force: true });
mkdirSync(profile, { recursive: true });

const flags = [
  `--user-data-dir=${profile}`, "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check",
  "--host-resolver-rules=MAP labshelf.org 127.0.0.1:8443", "--ignore-certificate-errors",
  ...(has("--headed") ? [] : ["--headless=new"]),
  // Treat the mapped site as a public server, as the real labshelf.org is, so Local Network Access applies.
  ...(has("--public") ? ["--ip-address-space-overrides=127.0.0.1:8443=public"] : []),
  "about:blank",
];
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", flags, { stdio: ["ignore", "ignore", "pipe"] });
chrome.stderr.on("data", (d) => { for (const l of String(d).split("\n")) if (/local network|private network|LNA|PNA/i.test(l)) log({ stderr: l }); });
log({ chrome: "launched", flags });

let port;
for (let i = 0; i < 100 && !port; i++) {
  await new Promise((r) => setTimeout(r, 100));
  const f = profile + "/DevToolsActivePort";
  if (existsSync(f)) port = readFileSync(f, "utf8").split("\n")[0];
}
const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
log({ browser: version.Browser, protocol: version["Protocol-Version"] });
const cdp = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((r) => (cdp.onopen = r));
let nextId = 0; const waiting = new Map(); const listeners = [];
cdp.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } else for (const l of listeners) l(m);
};
const send = (method, params = {}, sessionId) => new Promise((r) => { const id = ++nextId; waiting.set(id, r); cdp.send(JSON.stringify({ id, method, params, sessionId })); });

const url = `https://labshelf.org/spike/helper/?${arg("--query", "")}`;
const perm = arg("--perm", undefined);
if (perm) {
  for (const n of (arg("--perm-names", "local-network-access,local-network,loopback-network")).split(",")) {
    const r = await send("Browser.setPermission", { permission: { name: n }, setting: perm, origin: "https://labshelf.org" });
    log({ setPermission: n, setting: perm, result: r.error ? r.error.message : "ok" });
  }
}
const { result: { targetId } } = await send("Target.createTarget", { url: "about:blank" });
const { result: { sessionId } } = await send("Target.attachToTarget", { targetId, flatten: true });
let finished;
const done = new Promise((r) => (finished = r));
listeners.push((m) => {
  if (m.sessionId !== sessionId) return;
  if (m.method === "Runtime.consoleAPICalled") {
    const text = m.params.args.map((a) => a.value ?? a.description).join(" ");
    log({ console: text });
    if (text.includes('"step":"done"')) finished();
  } else if (m.method === "Log.entryAdded") log({ logEntry: m.params.entry.text, level: m.params.entry.level, source: m.params.entry.source, url: m.params.entry.url });
  else if (m.method === "Audits.issueAdded") log({ issue: m.params.issue });
  else if (m.method === "Runtime.exceptionThrown") log({ exception: m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text });
});
for (const d of ["Runtime.enable", "Log.enable", "Audits.enable", "Page.enable"]) await send(d, {}, sessionId);
await send("Page.navigate", { url }, sessionId);
log({ navigate: url });
await Promise.race([done, new Promise((r) => setTimeout(() => { log({ timeout: "no done within " + arg("--wait", "45") + " s" }); r(); }, Number(arg("--wait", "45")) * 1000))]);
if (has("--shot")) {
  const shot = await send("Page.captureScreenshot", { format: "png" }, sessionId);
  if (shot.result) { writeFileSync(`${here}evidence/chrome-${name}.png`, Buffer.from(shot.result.data, "base64")); log({ screenshot: `evidence/chrome-${name}.png` }); }
}
if (has("--install")) {
  const r = await send("PWA.install", { manifestId: "https://labshelf.org/spike/helper/?auto=1" });
  log({ pwaInstall: r.error ? r.error.message : "ok" });
}
await send("Browser.close").catch(() => undefined);
setTimeout(() => { chrome.kill("SIGKILL"); process.exit(0); }, 1500);
