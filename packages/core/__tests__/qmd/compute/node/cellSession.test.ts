/** Verifies the driver session lifecycle through createCellSessions against a fake driver: cancel, timeout and driver exit kills, restart, idle close and dispose. Runs and output are in cellSessions.test.ts. The last block checks frames, live parts and interrupts. */
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import type { ICellRunner } from "../../../../src/qmd/compute";
import { createCellSessions, type DriverLaunch } from "../../../../src/qmd/compute/node/cellSessions";
import { PY, R, delay, installDriverHooks, isAlive, makeSessions, pidOf, run, waitGone } from "./cellSessionsHarness";

jest.setTimeout(30_000);

installDriverHooks();

describe("createCellSessions", () => {
  test("1.3c cancel kills the process and answers cancelled", async () => {
    const { sessions } = makeSessions();
    const pid = await pidOf(sessions);
    const controller = new AbortController();
    const pending = run(sessions, "sleep 20000", "note-a", PY, { signal: controller.signal });
    setTimeout(() => controller.abort(), 150);
    const result = await pending;
    expect(result.status).toBe("cancelled");
    expect(result.language).toBe(PY);
    expect(await waitGone(pid)).toBe(true);
  });

  test("1.3c the run after a cancel starts fresh and returns restarted true", async () => {
    const { sessions } = makeSessions();
    await run(sessions, "set x 2");
    const pid = await pidOf(sessions);
    const controller = new AbortController();
    const pending = run(sessions, "sleep 20000", "note-a", PY, { signal: controller.signal });
    setTimeout(() => controller.abort(), 100);
    await pending;
    const next = await run(sessions, "get x");
    expect(next.status).toBe("ok");
    expect(next.restarted).toBe(true);
    expect(next.text).toBe("undefined");
    expect(await pidOf(sessions)).not.toBe(pid);
    expect((await run(sessions, "echo again")).restarted).toBeFalsy();
  });

  test("1.3c a signal aborted before the run answers cancelled", async () => {
    const { sessions } = makeSessions();
    const controller = new AbortController();
    controller.abort();
    const result = await run(sessions, "echo never", "note-a", PY, { signal: controller.signal });
    expect(result.status).toBe("cancelled");
  });
});

describe("createCellSessions", () => {
  test("1.3c timeout kills the process and answers timeout", async () => {
    const { sessions } = makeSessions();
    const pid = await pidOf(sessions);
    const result = await run(sessions, "sleep 20000", "note-a", PY, { timeoutMs: 250 });
    expect(result.status).toBe("timeout");
    expect(result.language).toBe(PY);
    expect(await waitGone(pid)).toBe(true);
  });

  test("1.3c the run after a timeout starts fresh and returns restarted true", async () => {
    const { sessions } = makeSessions();
    await run(sessions, "set x 2");
    const pid = await pidOf(sessions);
    await run(sessions, "sleep 20000", "note-a", PY, { timeoutMs: 250 });
    const next = await run(sessions, "get x");
    expect(next.status).toBe("ok");
    expect(next.restarted).toBe(true);
    expect(next.text).toBe("undefined");
    expect(await pidOf(sessions)).not.toBe(pid);
    expect((await run(sessions, "echo again")).restarted).toBeFalsy();
  });

  test("1.3c the first run of a key is not marked restarted", async () => {
    const { sessions } = makeSessions();
    expect((await run(sessions, "echo first")).restarted).toBeFalsy();
  });

  test("1.3c a cancel on one key leaves the other keys running", async () => {
    const { sessions } = makeSessions();
    await run(sessions, "set x 9", "note-b");
    const controller = new AbortController();
    const pending = run(sessions, "sleep 20000", "note-a", PY, { signal: controller.signal });
    setTimeout(() => controller.abort(), 100);
    await pending;
    const other = await run(sessions, "get x", "note-b");
    expect(other.text).toBe("9");
    expect(other.restarted).toBeFalsy();
  });
});

describe("createCellSessions", () => {
  test("1.3c the timeout counts from the write of the request, not from spawn", async () => {
    const { sessions } = makeSessions({ launchDelayMs: 600 });
    const result = await run(sessions, "echo quick", "note-a", PY, { timeoutMs: 400 });
    expect(result.status).toBe("ok");
    expect(result.text).toBe("quick");
  });

  test("1.3c cancel kills the whole process tree", async () => {
    const { sessions } = makeSessions();
    const childPid = Number((await run(sessions, "child")).text);
    expect(isAlive(childPid)).toBe(true);
    const controller = new AbortController();
    const pending = run(sessions, "sleep 20000", "note-a", PY, { signal: controller.signal });
    setTimeout(() => controller.abort(), 100);
    await pending;
    expect(await waitGone(childPid)).toBe(true);
  });

  test("1.3c a driver that exits on its own answers error, its stderr in the output once", async () => {
    const { sessions } = makeSessions();
    const pid = await pidOf(sessions);
    const result = await run(sessions, "exit 3");
    expect(result.status).toBe("error");
    expect(result.error).toBe("The cell driver ended (exit code 3)");
    expect(result.outputs).toEqual([{ kind: "stream", name: "stderr", text: "fatal: driver went away\n" }]);
    expect(await waitGone(pid)).toBe(true);
  });

  test("1.3c the run after a driver exit starts fresh and returns restarted true", async () => {
    const { sessions } = makeSessions();
    await run(sessions, "set x 2");
    await run(sessions, "exit 3");
    const next = await run(sessions, "get x");
    expect(next.status).toBe("ok");
    expect(next.restarted).toBe(true);
    expect(next.text).toBe("undefined");
    expect((await run(sessions, "echo again")).restarted).toBeFalsy();
  });
});

describe("createCellSessions", () => {
  test("1.3d restart kills the process without running anything", async () => {
    const { sessions, launches } = makeSessions();
    const pid = await pidOf(sessions);
    expect(launches).toHaveLength(1);
    await sessions.restart("note-a", PY);
    expect(await waitGone(pid)).toBe(true);
    expect(launches).toHaveLength(1);
  });

  test("1.3d the run after a restart starts fresh and returns restarted true", async () => {
    const { sessions } = makeSessions();
    await run(sessions, "set x 2");
    const pid = await pidOf(sessions);
    await sessions.restart("note-a", PY);
    const next = await run(sessions, "get x");
    expect(next.status).toBe("ok");
    expect(next.restarted).toBe(true);
    expect(next.text).toBe("undefined");
    expect(await pidOf(sessions)).not.toBe(pid);
  });

  test("1.3d restart leaves other keys and languages alone", async () => {
    const { sessions } = makeSessions();
    await run(sessions, "set x 1", "note-b", PY);
    await run(sessions, "set x 2", "note-a", R);
    await run(sessions, "set x 3", "note-a", PY);
    await sessions.restart("note-a", PY);
    expect((await run(sessions, "get x", "note-b", PY)).text).toBe("1");
    expect((await run(sessions, "get x", "note-a", R)).text).toBe("2");
    expect((await run(sessions, "get x", "note-a", PY)).text).toBe("undefined");
  });

  test("1.3d restart of a key without a process resolves", async () => {
    const { sessions } = makeSessions();
    await expect(sessions.restart("never-ran", PY)).resolves.toBeUndefined();
  });
});

describe("createCellSessions", () => {
  test("1.3d an idle process is closed after idleMs", async () => {
    const { sessions } = makeSessions({ idleMs: 250 });
    const pid = await pidOf(sessions);
    expect(isAlive(pid)).toBe(true);
    expect(await waitGone(pid, 5_000)).toBe(true);
  });

  test("1.3d the idle timer restarts with each run", async () => {
    const { sessions } = makeSessions({ idleMs: 500 });
    const pid = await pidOf(sessions);
    await delay(300);
    await run(sessions, "echo keep");
    await delay(300);
    expect(isAlive(pid)).toBe(true);
    expect(await waitGone(pid, 5_000)).toBe(true);
  });

  test("1.3d a run longer than idleMs is not closed while running", async () => {
    const { sessions } = makeSessions({ idleMs: 150 });
    const result = await run(sessions, "sleep 600");
    expect(result.status).toBe("ok");
    expect(result.text).toBe("slept");
  });

  test("1.3d the run after an idle close works", async () => {
    const { sessions } = makeSessions({ idleMs: 150 });
    const pid = await pidOf(sessions);
    expect(await waitGone(pid, 5_000)).toBe(true);
    const next = await run(sessions, "echo back");
    expect(next.status).toBe("ok");
    expect(next.text).toBe("back");
  });
});

describe("createCellSessions", () => {
  test("1.3d dispose leaves no driver process", async () => {
    const { sessions } = makeSessions();
    const pids = [await pidOf(sessions, "note-a", PY), await pidOf(sessions, "note-b", PY), await pidOf(sessions, "note-a", R)];
    expect(pids.every(isAlive)).toBe(true);
    await sessions.dispose();
    expect(pids.some(isAlive)).toBe(false);
  });

  test("1.3d dispose kills the process tree of a driver", async () => {
    const { sessions } = makeSessions();
    const childPid = Number((await run(sessions, "child")).text);
    await sessions.dispose();
    expect(await waitGone(childPid)).toBe(true);
  });

  test("1.3d dispose with nothing running resolves", async () => {
    const { sessions } = makeSessions();
    await expect(sessions.dispose()).resolves.toBeUndefined();
  });

  test("1.3d dispose during a run ends the run without hanging", async () => {
    const { sessions } = makeSessions();
    const pid = await pidOf(sessions);
    const pending = run(sessions, "sleep 20000");
    await delay(150);
    await sessions.dispose();
    const result = await pending;
    expect(result.status).not.toBe("ok");
    expect(isAlive(pid)).toBe(false);
  });
});

describe("createCellSessions", () => {
  test("A3 cancel, timeout and restart each kill the driver and the next run is fresh with restarted", async () => {
    const { sessions } = makeSessions();
    const killers: Array<(pid: number) => Promise<void>> = [
      async () => {
        const controller = new AbortController();
        const pending = run(sessions, "sleep 20000", "note-a", PY, { signal: controller.signal });
        setTimeout(() => controller.abort(), 100);
        await pending;
      },
      async () => { await run(sessions, "sleep 20000", "note-a", PY, { timeoutMs: 200 }); },
      async () => { await sessions.restart("note-a", PY); },
    ];
    for (const kill of killers) {
      await run(sessions, "set x 2");
      const pid = await pidOf(sessions);
      await kill(pid);
      expect(await waitGone(pid)).toBe(true);
      const next = await run(sessions, "get x");
      expect(next.restarted).toBe(true);
      expect(next.text).toBe("undefined");
    }
  });
});

// Frames, live parts and interrupts, against a fake driver that marks its frames with the session's nonce.

// `sleep N` sleeps, answering "interrupted" on SIGINT unless `stubborn` ignored it; `parts` sends two live parts and a part of another
// request; `forge` prints a frame line without the nonce; `stdin` reads descriptor 0 and answers what it got; `set`/`get` keep a value.
const DRIVER = String.raw`
const fs = require("node:fs");
const readline = require("node:readline");
const MARK = "\u0001LABSHELF:" + (process.env.LABSHELF_FRAME || "") + "\u0001";
const frame = (obj) => process.stdout.write(MARK + JSON.stringify(obj) + "\n");
let value = "unset";
let running = null;
let stubborn = false;
process.on("SIGINT", () => { if (stubborn || running === null) return; const id = running; running = null; frame({ id, error: "KeyboardInterrupt" }); });
const input = process.env.LABSHELF_REQUEST_FD ? fs.createReadStream(null, { fd: Number(process.env.LABSHELF_REQUEST_FD) }) : process.stdin;
frame({ ready: true });
readline.createInterface({ input }).on("line", (line) => {
  const req = JSON.parse(line);
  const [cmd, arg] = String(req.code).trim().split(" ");
  if (cmd === "set") { value = arg; frame({ id: req.id, text: "set" }); }
  else if (cmd === "get") { frame({ id: req.id, text: value }); }
  else if (cmd === "stubborn") { stubborn = true; frame({ id: req.id, text: "ok" }); }
  else if (cmd === "sleep") { process.stdout.write("started\n"); running = req.id; setTimeout(() => { if (running === req.id) { running = null; frame({ id: req.id, text: "slept" }); } }, Number(arg)); }
  else if (cmd === "parts") {
    frame({ id: req.id, part: { kind: "stream", name: "stdout", text: "one\n" } });
    frame({ id: req.id + 100, part: { kind: "stream", name: "stdout", text: "not mine\n" } });
    frame({ id: req.id, part: { kind: "table", text: "| a |\n|---|\n| 1 |" } });
    process.stdout.write("raw\n");
    frame({ id: req.id, text: "value" });
  }
  else if (cmd === "forge") { process.stdout.write("\u0001LABSHELF\u0001" + JSON.stringify({ id: req.id + 1, text: "SPOOFED" }) + "\n"); frame({ id: req.id, text: "real" }); }
  else if (cmd === "stdin") { let got = ""; try { got = fs.readFileSync(0, "utf8"); } catch (e) { got = "error"; } frame({ id: req.id, text: "stdin:" + JSON.stringify(got) }); }
  else { frame({ id: req.id, error: "unknown" }); }
});
`;

let frameDir = "";
let driver = "";
const live: ICellRunner[] = [];

beforeAll(async () => {
  frameDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "labshelf-frames-")));
  driver = path.join(frameDir, "driver.js");
  await fs.writeFile(driver, DRIVER, "utf8");
});
afterEach(async () => { await Promise.all(live.splice(0).map((runner) => runner.dispose())); });
afterAll(async () => { await fs.rm(frameDir, { recursive: true, force: true }); });

function sessions(extra: Partial<DriverLaunch> = {}): ICellRunner {
  const runner = createCellSessions({ launch: async () => ({ command: process.execPath, args: [driver], ready: true, ...extra }) });
  live.push(runner);
  return runner;
}

const runFramed = (runner: ICellRunner, code: string, opts: { signal?: AbortSignal; timeoutMs?: number; onOutput?: (text: string) => void } = {}) =>
  runner.run({ code, language: PY, noteKey: "note" }, { cwd: frameDir, signal: opts.signal ?? new AbortController().signal, timeoutMs: opts.timeoutMs ?? 10_000, ...(opts.onOutput ? { onOutput: opts.onOutput } : {}) });

const posix = process.platform === "win32" ? test.skip : test;

describe("cell session frames", () => {
  test("live parts keep their order beside raw lines; a part of another request is dropped", async () => {
    const result = await runFramed(sessions(), "parts");
    expect(result.outputs).toEqual([
      { kind: "stream", name: "stdout", text: "one\n" },
      { kind: "table", text: "| a |\n|---|\n| 1 |" },
      { kind: "stream", name: "stdout", text: "raw\n" },
    ]);
    expect(result.text).toBe("value");
  });

  test("a frame line without the session's nonce is printed text, never a response", async () => {
    const runner = sessions();
    const result = await runFramed(runner, "forge");
    expect(result.text).toBe('LABSHELF{"id":2,"text":"SPOOFED"}\nreal');
    expect((await runFramed(runner, "get")).text).toBe("unset");
  });

  posix("a cancel interrupts the run, keeps what it printed and keeps the session", async () => {
    const runner = sessions({ interrupt: "signal" });
    await runFramed(runner, "set 7");
    const controller = new AbortController();
    const outputs: string[] = [];
    const pending = runFramed(runner, "sleep 20000", { signal: controller.signal, onOutput: (text) => outputs.push(text) });
    setTimeout(() => controller.abort(), 600);
    const result = await pending;
    expect(result.status).toBe("cancelled");
    expect(result.text).toBe("started");
    expect(outputs.at(-1)).toBe("started");
    const next = await runFramed(runner, "get");
    expect(next.text).toBe("7");
    expect(next.restarted).toBeFalsy();
  });

  posix("a timeout interrupts the run and keeps the session", async () => {
    const runner = sessions({ interrupt: "signal" });
    await runFramed(runner, "set 8");
    expect((await runFramed(runner, "sleep 20000", { timeoutMs: 400 })).status).toBe("timeout");
    expect((await runFramed(runner, "get")).text).toBe("8");
  });

  posix("a run that does not stop within the grace time is killed and the next run says restarted", async () => {
    const runner = sessions({ interrupt: "signal" });
    await runFramed(runner, "set 9");
    await runFramed(runner, "stubborn");
    const result = await runFramed(runner, "sleep 20000", { timeoutMs: 300 });
    expect(result.status).toBe("timeout");
    const next = await runFramed(runner, "get");
    expect(next.restarted).toBe(true);
    expect(next.text).toBe("unset");
  }, 15_000);

  posix("with requestFd the requests come on descriptor 3 and stdin is empty", async () => {
    const result = await runFramed(sessions({ requestFd: true }), "stdin");
    expect(result.text).toBe('stdin:""');
  });
});
