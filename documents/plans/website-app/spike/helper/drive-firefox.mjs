// SPIKE (throwaway): launches Firefox Developer Edition headless with a fresh profile, routes labshelf.org:443 through the
// spike's CONNECT proxy, opens the page over WebDriver BiDi and writes console and log entries to evidence/firefox-<name>.log.
// Usage: node drive-firefox.mjs <name> [--headed] [--public] [--pref k=v ...] [--perm granted|denied] [--query q] [--wait s]
import { spawn } from "node:child_process";
import { writeFileSync, appendFileSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const name = process.argv[2];
const has = (f) => process.argv.includes(f);
const arg = (f, d) => { const i = process.argv.indexOf(f); return i > 0 ? process.argv[i + 1] : d; };
const profile = here + "profiles/firefox-" + name;
const logFile = `${here}evidence/firefox-${name}.log`;
writeFileSync(logFile, "");
const log = (o) => { const l = JSON.stringify(o); console.log(l); appendFileSync(logFile, l + "\n"); };
rmSync(profile, { recursive: true, force: true });
mkdirSync(profile, { recursive: true });

const direct = has("--direct"); // no proxy: resolve every name to 127.0.0.1, page at https://labshelf.org:8443
const prefs = {
  ...(direct ? { "network.dns.forceResolve": "127.0.0.1", "network.proxy.type": 0 } : {}),
  "network.proxy.type": direct ? 0 : 1, "network.proxy.ssl": "127.0.0.1", "network.proxy.ssl_port": 8444, "network.proxy.http": "127.0.0.1", "network.proxy.http_port": 8444,
  "network.proxy.no_proxies_on": "", "browser.shell.checkDefaultBrowser": false, "datareporting.policy.dataSubmissionEnabled": false,
  "browser.aboutwelcome.enabled": false, "app.update.disabledForTesting": true,
  // The page's peer is the proxy (127.0.0.1:8444); mark it public, as the real labshelf.org is.
  ...(has("--public") ? { "network.lna.address_space.public.override": "127.0.0.1:8444,127.0.0.1:8443" } : {}),
};
for (let i = 0; i < process.argv.length; i++) if (process.argv[i] === "--pref") {
  const [k, v] = process.argv[i + 1].split("=");
  prefs[k] = v === "true" ? true : v === "false" ? false : /^\d+$/.test(v) ? Number(v) : v;
}
writeFileSync(profile + "/user.js", Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("\n") + "\n");
log({ prefs });

const port = 9333;
const ff = spawn("/Applications/Firefox Developer Edition.app/Contents/MacOS/firefox",
  ["-profile", profile, "-no-remote", "--remote-debugging-port", String(port), ...(has("--headed") ? [] : ["-headless"]), "about:blank"],
  { stdio: ["ignore", "ignore", "pipe"] });
let ready;
const up = new Promise((r) => (ready = r));
ff.stderr.on("data", (d) => { if (String(d).includes("WebDriver BiDi listening")) ready(); });
await Promise.race([up, new Promise((r) => setTimeout(r, 15000))]);

const bidi = new WebSocket(`ws://127.0.0.1:${port}/session`);
await new Promise((r, j) => { bidi.onopen = r; bidi.onerror = j; });
let nextId = 0; const waiting = new Map(); const listeners = [];
bidi.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } else for (const l of listeners) l(m);
};
const send = (method, params = {}) => new Promise((r) => { const id = ++nextId; waiting.set(id, r); bidi.send(JSON.stringify({ id, method, params })); });

const session = await send("session.new", { capabilities: { alwaysMatch: { acceptInsecureCerts: true, unhandledPromptBehavior: { default: "ignore" } } } });
log({ browser: session.result?.capabilities?.browserName, version: session.result?.capabilities?.browserVersion, error: session.error, message: session.message });
await send("session.subscribe", { events: ["log.entryAdded", "browsingContext.userPromptOpened"] });
const perm = arg("--perm", undefined);
if (perm) for (const n of ["local-network-access", "local-network", "loopback-network"]) {
  const r = await send("permissions.setPermission", { descriptor: { name: n }, state: perm, origin: direct ? "https://labshelf.org:8443" : "https://labshelf.org" });
  log({ setPermission: n, state: perm, result: r.error ? `${r.error}: ${r.message}` : "ok" });
}
let finished;
const done = new Promise((r) => (finished = r));
listeners.push((m) => {
  if (m.method === "log.entryAdded") {
    const p = m.params;
    log({ type: p.type, level: p.level, text: p.text, source: p.source?.realm ? undefined : p.source });
    if (String(p.text).includes('"step":"done"')) finished();
  } else if (m.method) log({ event: m.method, params: m.params });
});
const tree = await send("browsingContext.getTree", {});
const context = tree.result.contexts[0].context;
const url = `https://labshelf.org${direct ? ":8443" : ""}/spike/helper/?${arg("--query", "")}`;
const nav = await send("browsingContext.navigate", { context, url, wait: "complete" });
log({ navigate: url, result: nav.error ? `${nav.error}: ${nav.message}` : "ok" });
await Promise.race([done, new Promise((r) => setTimeout(() => { log({ timeout: `no done within ${arg("--wait", "45")} s` }); r(); }, Number(arg("--wait", "45")) * 1000))]);
if (has("--shot")) {
  const shot = await send("browsingContext.captureScreenshot", { context });
  if (shot.result) { writeFileSync(`${here}evidence/firefox-${name}.png`, Buffer.from(shot.result.data, "base64")); log({ screenshot: `evidence/firefox-${name}.png` }); }
}
await send("session.end").catch(() => undefined);
ff.kill("SIGTERM");
setTimeout(() => { ff.kill("SIGKILL"); process.exit(0); }, 2000);
