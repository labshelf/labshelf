/** Verifies createCellSessions through ICellRunner against a fake driver: shared state per (note key, language), output capture, the ready handshake and the missing status. Lifecycle (cancel, timeout, restart, idle, dispose) is in cellSessions.lifecycle.test.ts. */
import { promises as fs } from "node:fs";
import * as path from "node:path";

import { createCellSessions } from "../../../../src/qmd/compute/node/cellSessions";
import { fakeLogger } from "../../../support/fakeLogger";
import { MATH, PY, R, dirs, installDriverHooks, makeSessions, pidOf, run, track } from "./cellSessionsHarness";

jest.setTimeout(30_000);

installDriverHooks();

describe("createCellSessions", () => {
  test("1.3a two runs on one key share state in the driver", async () => {
    const { sessions } = makeSessions();
    const set = await run(sessions, "set x 2");
    const got = await run(sessions, "get x");
    expect(set.status).toBe("ok");
    expect(got.status).toBe("ok");
    expect(got.text).toBe("2");
    expect(got.language).toBe(PY);
    expect(typeof got.durationMs).toBe("number");
  });

  test("1.3a two note keys do not share state", async () => {
    const { sessions } = makeSessions();
    await run(sessions, "set x 2", "note-a");
    const other = await run(sessions, "get x", "note-b");
    expect(other.text).toBe("undefined");
    expect(await pidOf(sessions, "note-a")).not.toBe(await pidOf(sessions, "note-b"));
  });

  test("1.3a two languages of one note key do not share state", async () => {
    const { sessions } = makeSessions();
    await run(sessions, "set x 2", "note-a", PY);
    const other = await run(sessions, "get x", "note-a", R);
    expect(other.text).toBe("undefined");
    expect(other.language).toBe(R);
  });

  test("1.3a starts no process until the first run and launches once per key", async () => {
    const { sessions, launches } = makeSessions();
    expect(launches).toEqual([]);
    await run(sessions, "set x 1", "note-a", MATH);
    await run(sessions, "get x", "note-a", MATH);
    expect(launches).toEqual([MATH]);
    await run(sessions, "get x", "note-b", MATH);
    expect(launches).toEqual([MATH, MATH]);
  });
});

describe("createCellSessions", () => {
  test("1.3a serialises concurrent runs on one key in request order", async () => {
    const { sessions } = makeSessions();
    const [set, got, slept, after] = await Promise.all([
      run(sessions, "set x 7"),
      run(sessions, "get x"),
      run(sessions, "sleep 100"),
      run(sessions, "echo after"),
    ]);
    expect(set.status).toBe("ok");
    expect(got.text).toBe("7");
    expect(slept.text).toBe("slept");
    expect(after.text).toBe("after");
  });

  test("1.3a returns the latex of a response line", async () => {
    const { sessions } = makeSessions();
    const result = await run(sessions, "latex x^{2}");
    expect(result.status).toBe("ok");
    expect(result.latex).toBe("x^{2}");
  });

  test("1.3a returns the error of a response line as status error", async () => {
    const { sessions } = makeSessions();
    const result = await run(sessions, "fail boom happened");
    expect(result.status).toBe("error");
    expect(result.error).toContain("boom happened");
    expect((await run(sessions, "echo still-alive")).text).toBe("still-alive");
  });

  test("1.3a spawns the driver in the working directory of the run", async () => {
    const { sessions } = makeSessions();
    const result = await run(sessions, "cwd");
    expect(await fs.realpath(result.text ?? "")).toBe(dirs.cwdDir);
  });

  test("1.3a spawns with PYTHONIOENCODING utf-8 and the launch env", async () => {
    const { sessions } = makeSessions({ env: { LABSHELF_TEST_VAR: "from-launch" } });
    expect((await run(sessions, "env PYTHONIOENCODING")).text).toBe("utf-8");
    expect((await run(sessions, "env LABSHELF_TEST_VAR")).text).toBe("from-launch");
  });
});

describe("createCellSessions", () => {
  test("1.3b prints before the response line end up in the result text", async () => {
    const { sessions } = makeSessions();
    const result = await run(sessions, "print hello world");
    expect(result.status).toBe("ok");
    expect(result.text).toContain("hello world");
    expect(result.text).toContain("done");
    expect((result.text ?? "").indexOf("hello world")).toBeLessThan((result.text ?? "").indexOf("done"));
  });

  test("1.3b stderr lines before the response are a stderr part, before the value", async () => {
    const { sessions } = makeSessions();
    const result = await run(sessions, "printerr careful now");
    expect(result.status).toBe("ok");
    expect(result.outputs).toEqual([{ kind: "stream", name: "stderr", text: "careful now\n" }]);
    expect(result.text).toBe("done");
  });

  test("1.3b prints do not break the next run", async () => {
    const { sessions } = makeSessions();
    await run(sessions, "set x 2");
    await run(sessions, "print noise");
    await run(sessions, "printerr more noise");
    const next = await run(sessions, "get x");
    expect(next.status).toBe("ok");
    expect(next.text).toBe("2");
  });

  test("1.3b splits lines on CRLF as well as LF", async () => {
    const { sessions } = makeSessions();
    const result = await run(sessions, "crlf", "crlf-note");
    expect(result.status).toBe("ok");
    expect(result.text).toContain("crlfline");
    expect(result.text).toContain("done");
    expect(result.text).not.toContain("\r");
    expect((await run(sessions, "echo next", "crlf-note")).text).toBe("next");
  });
});

describe("createCellSessions", () => {
  test("1.3e launch undefined gives status missing with the language", async () => {
    const { sessions } = makeSessions({ missing: [R] });
    const result = await run(sessions, "echo hi", "note-a", R);
    expect(result.status).toBe("missing");
    expect(result.language).toBe(R);
  });

  test("1.3e a missing language does not affect the others", async () => {
    const { sessions } = makeSessions({ missing: [MATH] });
    expect((await run(sessions, "echo hi", "note-a", MATH)).status).toBe("missing");
    const py = await run(sessions, "echo hi", "note-a", PY);
    expect(py.status).toBe("ok");
    expect(py.text).toBe("hi");
  });

  test("1.3e launch is asked for the language of the run", async () => {
    const { sessions, launches } = makeSessions({ missing: [R, MATH] });
    await run(sessions, "echo hi", "note-a", R);
    await run(sessions, "echo hi", "note-a", MATH);
    expect(launches).toEqual([R, MATH]);
  });
});

describe("createCellSessions", () => {
  test("2.2 a launch with ready keeps the output printed before the ready line out of the first cell", async () => {
    const readyDriver = path.join(dirs.workDir, "readyDriver.js");
    await fs.writeFile(readyDriver, String.raw`
const readline = require("node:readline");
const SENT = "\u0001LABSHELF:" + (process.env.LABSHELF_FRAME || "") + "\u0001";
process.stderr.write("licence banner\n");
process.stdout.write("startup noise\n");
setTimeout(() => {
  process.stderr.write("late banner\n");
  process.stdout.write(SENT + JSON.stringify({ ready: true }) + "\n");
  // Like the Wolfram kernel, the driver reads requests only once it has started.
  readline.createInterface({ input: process.stdin }).on("line", (line) => {
    const req = JSON.parse(line);
    process.stdout.write(SENT + JSON.stringify({ id: req.id, text: "answer" }) + "\n");
  });
}, 100);
`, "utf8");
    const logger = fakeLogger();
    const sessions = createCellSessions({ logger, launch: async () => ({ command: process.execPath, args: [readyDriver], ready: true }) });
    track(sessions);
    const first = await run(sessions, "anything");
    expect(first.status).toBe("ok");
    expect(first.text).toBe("answer");
    expect(logger.logs.some((entry) => entry.level === "INFO" && entry.message.includes("before it was ready"))).toBe(true);
  });
});

/** Verifies that durationMs measures only the driver round trip: the wait behind an earlier cell and the driver launch are not counted (1.1e). */
describe("1.1 durationMs is the driver round trip", () => {
  test("1.1e a cell queued behind a slow one reports a duration without the wait", async () => {
    const { sessions } = makeSessions();
    const slow = run(sessions, "sleep 800");
    const fast = run(sessions, "echo quick");
    const [slowResult, fastResult] = await Promise.all([slow, fast]);
    expect(fastResult.status).toBe("ok");
    expect(fastResult.text).toBe("quick");
    expect(fastResult.durationMs).toBeLessThan(400);
    expect(slowResult.durationMs).toBeGreaterThanOrEqual(700);
  });

  test("1.1e a cell queued behind two slow ones still excludes the wait", async () => {
    const { sessions } = makeSessions();
    const first = run(sessions, "sleep 500");
    const second = run(sessions, "sleep 500");
    const third = run(sessions, "echo quick");
    const [, secondResult, thirdResult] = await Promise.all([first, second, third]);
    expect(secondResult.durationMs).toBeGreaterThanOrEqual(450);
    expect(secondResult.durationMs).toBeLessThan(900);
    expect(thirdResult.durationMs).toBeLessThan(400);
  });

  test("1.1e a slow launch of the driver is not counted in the duration", async () => {
    const { sessions } = makeSessions({ launchDelayMs: 900 });
    const result = await run(sessions, "echo quick", "note-a", MATH);
    expect(result.status).toBe("ok");
    expect(result.durationMs).toBeLessThan(500);
  });

  test("1.1e a lone cell still reports the time its driver took", async () => {
    const { sessions } = makeSessions();
    const result = await run(sessions, "sleep 300", "note-a", PY);
    expect(result.status).toBe("ok");
    expect(result.durationMs).toBeGreaterThanOrEqual(250);
    expect(result.durationMs).toBeLessThan(2_000);
  });
});

describe("createCellSessions variables", () => {
  test("1.1a variables with no live session resolves none and starts no process", async () => {
    const { sessions, launches } = makeSessions();
    await expect(sessions.variables?.("note-a", PY)).resolves.toEqual({ state: "none" });
    expect(launches).toEqual([]);
    await run(sessions, "set x 1", "note-a", R);
    await expect(sessions.variables?.("note-a", PY)).resolves.toEqual({ state: "none" });
    expect(launches).toEqual([R]);
  });

  test("1.1b after a run variables answers the live session's variables", async () => {
    const { sessions } = makeSessions();
    await run(sessions, "set n0 150");
    await expect(sessions.variables?.("note-a", PY)).resolves.toEqual({ state: "ok", variables: [{ name: "n0", type: "str", summary: "150" }], truncated: false });
  });

  test("1.1b a variables call made while a run is queued resolves after that run, with its variables", async () => {
    const { sessions } = makeSessions({ launchDelayMs: 100 });
    const order: string[] = [];
    const first = run(sessions, "set a 1").then((result) => { order.push("run"); return result; });
    const listed = sessions.variables?.("note-a", PY).then((result) => { order.push("variables"); return result; });
    await first;
    expect(await listed).toEqual({ state: "ok", variables: [{ name: "a", type: "str", summary: "1" }], truncated: false });
    expect(order).toEqual(["run", "variables"]);
  });

  test("1.1d a malformed reply gives failed and the session stays alive", async () => {
    const { sessions, launches } = makeSessions();
    const pid = await pidOf(sessions);
    await run(sessions, "badvars");
    const result = await sessions.variables?.("note-a", PY);
    expect(result?.state).toBe("failed");
    expect(await pidOf(sessions)).toBe(pid);
    expect(launches).toEqual([PY]);
  });
});
