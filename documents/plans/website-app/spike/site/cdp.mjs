// Spike 1.2: minimal Chrome DevTools Protocol client over --remote-debugging-port (flat sessions). Throwaway.
import { spawn } from "node:child_process";
import { readFile, appendFile } from "node:fs/promises";
import { join } from "node:path";

export const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launchChrome({ profile, args = [], logFile }) {
  const proc = spawn(CHROME, [`--user-data-dir=${profile}`, "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", ...args, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  proc.stderr.on("data", (d) => appendFile(`${logFile}.stderr`, d));
  let port;
  for (let i = 0; i < 100 && !port; i++) { await sleep(200); try { port = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]; } catch {} }
  if (!port) throw new Error("Chrome did not open a debugging port");
  const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const cdp = await connect(webSocketDebuggerUrl, logFile);
  cdp.proc = proc;
  return cdp;
}

/** Branded Chrome ignores --load-extension; Extensions.loadUnpacked needs --remote-debugging-pipe plus --enable-unsafe-extension-debugging. */
export async function launchChromePipe({ profile, args = [], logFile }) {
  const proc = spawn(CHROME, [`--user-data-dir=${profile}`, "--remote-debugging-pipe", "--enable-unsafe-extension-debugging", "--no-first-run", "--no-default-browser-check", ...args, "about:blank"], { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] });
  proc.stderr.on("data", (d) => appendFile(`${logFile}.stderr`, d));
  const toChrome = proc.stdio[3];
  const fromChrome = proc.stdio[4];
  const ws = { onmessage: null, send: (text) => toChrome.write(`${text}\0`), close: () => toChrome.end() };
  let buf = "";
  fromChrome.on("data", (d) => {
    buf += d.toString("utf8");
    let i;
    while ((i = buf.indexOf("\0")) >= 0) { const msg = buf.slice(0, i); buf = buf.slice(i + 1); ws.onmessage?.({ data: msg }); }
  });
  const cdp = await connect(ws, logFile);
  cdp.proc = proc;
  return cdp;
}

async function connect(urlOrTransport, logFile) {
  let ws = urlOrTransport;
  if (typeof urlOrTransport === "string") {
    ws = new WebSocket(urlOrTransport);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  }
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(`${p.method}: ${m.error.message}`)) : p.res(m.result); return; }
    for (const l of listeners) l(m);
  };
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej, method }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
  const labels = new Map();
  listeners.push((m) => {
    if (m.method === "Runtime.consoleAPICalled") {
      const text = m.params.args.map((a) => a.value ?? a.description ?? a.unserializableValue ?? "").map((v) => typeof v === "string" ? v : JSON.stringify(v)).join(" ");
      void appendFile(logFile, `${new Date().toISOString()} [${labels.get(m.sessionId) ?? "?"}] ${m.params.type}: ${text}\n`);
    }
    if (m.method === "Runtime.exceptionThrown") void appendFile(logFile, `${new Date().toISOString()} [${labels.get(m.sessionId) ?? "?"}] EXCEPTION ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}\n`);
  });
  const note = (text) => appendFile(logFile, `${new Date().toISOString()} [driver] ${text}\n`);
  /** Attaches to a target, turns on console capture, returns an evaluate helper bound to it. */
  async function attach(targetId, label) {
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    labels.set(sessionId, label);
    await send("Runtime.enable", {}, sessionId);
    const evaluate = async (expression, timeoutMs = 30000) => {
      const r = await Promise.race([
        send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId),
        sleep(timeoutMs).then(() => ({ exceptionDetails: { text: `evaluate timed out after ${timeoutMs} ms` } })),
      ]);
      if (r.exceptionDetails) return { error: r.exceptionDetails.exception?.description ?? r.exceptionDetails.text };
      return r.result.value;
    };
    return { sessionId, evaluate, send: (m, p) => send(m, p, sessionId) };
  }
  async function open(url, label) {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const t = await attach(targetId, label);
    await t.send("Page.enable");
    await t.send("Page.navigate", { url });
    await sleep(1500);
    t.targetId = targetId;
    t.close = () => send("Target.closeTarget", { targetId });
    return t;
  }
  return { send, attach, open, note, listeners, close: () => ws.close() };
}
