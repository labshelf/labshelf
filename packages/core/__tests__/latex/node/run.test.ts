/** Verifies runCancellable ends a stuck process (timeout, SIGTERM to the group, SIGKILL after the grace period, separable streams), and a failed biber step becomes problems that say what failed. */
import { promises as fs } from "node:fs";
import * as path from "node:path";

import { BuildCancelled, findBiberProblems, ProcessTimedOut, runCancellable } from "../../../src/latex/node/run";
import { fakeLogger } from "../../support/fakeLogger";
import { cleanupTempDirs, makeTempDir } from "../../support/tempDirs";

afterEach(cleanupTempDirs);

const posixOnly = process.platform === "win32" ? describe.skip : describe;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/** Polls until the process is gone (a killed process can linger as a zombie for a moment under load); false on time-out. */
async function waitDead(pid: number, budgetMs: number): Promise<boolean> {
  const deadline = Date.now() + budgetMs;
  while (alive(pid)) {
    if (Date.now() >= deadline) { return false; }
    await sleep(20);
  }
  return true;
}

async function readPid(file: string): Promise<number> {
  for (let i = 0; i < 250; i += 1) {
    const text = await fs.readFile(file, "utf8").catch(() => "");
    if (text.trim() !== "") { return Number(text.trim()); }
    await sleep(20);
  }
  throw new Error("The child never wrote its pid");
}

async function script(body: string): Promise<{ dir: string; pidFile: string; executable: string }> {
  const dir = await makeTempDir();
  const pidFile = path.join(dir, "pid");
  const executable = path.join(dir, "child.sh");
  await fs.writeFile(executable, `#!/bin/sh\necho $$ > "${pidFile}"\n${body}\n`, { mode: 0o755 });
  return { dir, pidFile, executable };
}

const IGNORES_TERM = "trap '' TERM\nwhile :; do sleep 1; done";

posixOnly("runCancellable timeout", () => {
  it("12.2a rejects with ProcessTimedOut when the child outlives timeoutMs", async () => {
    const { dir, executable } = await script("sleep 30");
    const started = Date.now();
    const error = await runCancellable(executable, [], dir, new AbortController().signal, { timeoutMs: 200 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProcessTimedOut);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(BuildCancelled);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("12.2a names the timeout in the error", () => {
    const error = new ProcessTimedOut(1500);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ProcessTimedOut");
    expect(error.message).toContain("1500");
  });

  it("12.2a leaves no sleeping child behind after the timeout", async () => {
    const { dir, pidFile, executable } = await script("sleep 30");
    await runCancellable(executable, [], dir, new AbortController().signal, { timeoutMs: 1000 }).catch(() => undefined);
    const pid = await readPid(pidFile);
    expect(await waitDead(pid, 3000)).toBe(true);
  }, 20_000);

  it("12.2a kills a grandchild in the same process group", async () => {
    const { dir, executable } = await script('sleep 30 &\necho $! > "$0.grandchild"\nwait');
    await runCancellable(executable, [], dir, new AbortController().signal, { timeoutMs: 1500 }).catch(() => undefined);
    const grandchild = await readPid(`${executable}.grandchild`);
    expect(await waitDead(grandchild, 3000)).toBe(true);
  }, 20_000);

  it("12.2a ends at SIGTERM, without waiting for the grace period, when the child obeys it", async () => {
    const { dir, executable } = await script("sleep 30");
    const started = Date.now();
    await runCancellable(executable, [], dir, new AbortController().signal, { timeoutMs: 200, killGraceMs: 8000 }).catch(() => undefined);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("12.2a does not time out a child that finishes in time", async () => {
    const { dir, executable } = await script("echo done");
    const result = await runCancellable(executable, [], dir, new AbortController().signal, { timeoutMs: 10_000 });
    expect(result.code).toBe(0);
    expect(result.output).toBe("done\n");
  });
});

posixOnly("runCancellable escalation", () => {
  it("12.2b keeps a child that ignores SIGTERM alive until the grace period ends, then kills it", async () => {
    const { dir, pidFile, executable } = await script(IGNORES_TERM);
    const started = Date.now();
    const pending = runCancellable(executable, [], dir, new AbortController().signal, { timeoutMs: 1000, killGraceMs: 2500 });
    const settled = pending.catch((e: unknown) => e);
    const pid = await readPid(pidFile);
    // Check 700 ms after the timeout fired (SIGTERM sent), well inside the 2500 ms grace.
    await sleep(Math.max(0, started + 1700 - Date.now()));
    expect(alive(pid)).toBe(true);
    const error = await settled;
    expect(error).toBeInstanceOf(ProcessTimedOut);
    expect(Date.now() - started).toBeGreaterThanOrEqual(3400);
    expect(alive(pid)).toBe(false);
  }, 20_000);

  it("12.2b sends SIGKILL to the whole group, so a SIGTERM-ignoring grandchild dies too", async () => {
    const { dir, pidFile, executable } = await script(`trap '' TERM\n(trap '' TERM; while :; do sleep 1; done) &\necho $! > "$0.grandchild"\nwait`);
    await runCancellable(executable, [], dir, new AbortController().signal, { timeoutMs: 1000, killGraceMs: 400 }).catch(() => undefined);
    const pid = await readPid(pidFile);
    const grandchild = await readPid(`${executable}.grandchild`);
    expect(await waitDead(pid, 3000)).toBe(true);
    expect(await waitDead(grandchild, 3000)).toBe(true);
  }, 20_000);

  it("12.2b escalates a cancel to SIGKILL after the grace period and still rejects with BuildCancelled", async () => {
    const { dir, pidFile, executable } = await script(IGNORES_TERM);
    const controller = new AbortController();
    const settled = runCancellable(executable, [], dir, controller.signal, { killGraceMs: 600 }).catch((e: unknown) => e);
    const pid = await readPid(pidFile);
    controller.abort();
    await sleep(250);
    expect(alive(pid)).toBe(true);
    const error = await settled;
    expect(error).toBeInstanceOf(BuildCancelled);
    expect(error).not.toBeInstanceOf(ProcessTimedOut);
    expect(alive(pid)).toBe(false);
  });

  it("12.2b logs the escalation through the given logger", async () => {
    const { dir, executable } = await script(IGNORES_TERM);
    const logger = fakeLogger();
    await runCancellable(executable, [], dir, new AbortController().signal, { timeoutMs: 200, killGraceMs: 300, logger }).catch(() => undefined);
    expect(logger.logs.length + logger.errors.length).toBeGreaterThan(0);
  });
});

posixOnly("runCancellable unchanged behaviour", () => {
  it("12.2c returns only code and the merged output by default", async () => {
    const { dir, executable } = await script("echo out\necho err 1>&2\nexit 3");
    const result = await runCancellable(executable, [], dir, new AbortController().signal);
    expect(result.code).toBe(3);
    expect(result.output).toContain("out");
    expect(result.output).toContain("err");
    expect(Object.keys(result).sort()).toEqual(["code", "output"]);
  });

  it("12.2c gives stdout and stderr tails apart when separateStreams is set", async () => {
    const { dir, executable } = await script("echo out\necho err 1>&2");
    const result = await runCancellable(executable, [], dir, new AbortController().signal, { separateStreams: true });
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("out\n");
    expect(result.stderr).toBe("err\n");
    expect(result.output).toContain("out");
    expect(result.output).toContain("err");
  });

  it("12.2c keeps only the tail of each separated stream", async () => {
    const { dir, executable } = await script('i=0\nwhile [ $i -lt 3000 ]; do echo "line-$i-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"; i=$((i+1)); done\necho end 1>&2');
    const result = await runCancellable(executable, [], dir, new AbortController().signal, { separateStreams: true });
    expect(result.stdout!.length).toBeLessThanOrEqual(64 * 1024);
    expect(result.stdout).toContain("line-2999-");
    expect(result.stdout).not.toContain("line-0-");
    expect(result.stderr).toBe("end\n");
  });

  it("12.2c still delivers each chunk to onOutput with separateStreams", async () => {
    const { dir, executable } = await script("echo out\necho err 1>&2");
    let seen = "";
    await runCancellable(executable, [], dir, new AbortController().signal, { separateStreams: true, onOutput: (chunk) => { seen += chunk; } });
    expect(seen).toContain("out");
    expect(seen).toContain("err");
  });

  it("12.2c has no timeout by default", async () => {
    const { dir, executable } = await script("sleep 1\necho late");
    const result = await runCancellable(executable, [], dir, new AbortController().signal);
    expect(result).toEqual({ code: 0, output: "late\n" });
  });

  it("12.2c rejects at once with BuildCancelled when the signal is already aborted", async () => {
    const { dir, executable } = await script("echo hi");
    const controller = new AbortController();
    controller.abort();
    await expect(runCancellable(executable, [], dir, controller.signal)).rejects.toBeInstanceOf(BuildCancelled);
  });

  it("12.2c cancels a running child with BuildCancelled and ends it", async () => {
    const { dir, pidFile, executable } = await script("sleep 30");
    const controller = new AbortController();
    const settled = runCancellable(executable, [], dir, controller.signal).catch((e: unknown) => e);
    const pid = await readPid(pidFile);
    controller.abort();
    expect(await settled).toBeInstanceOf(BuildCancelled);
    expect(await waitDead(pid, 3000)).toBe(true);
  });

  it("12.2c passes env and shell options through as before", async () => {
    const dir = await makeTempDir();
    const result = await runCancellable('echo "$LS_PROBE"', [], dir, new AbortController().signal, { shell: true, env: { ...process.env, LS_PROBE: "probe" } });
    expect(result).toEqual({ code: 0, output: "probe\n" });
  });
});

const FAILED = "Latexmk: Error return from 'biber /o/main'\nLatexmk: Errors, so I did not complete making targets";

describe("findBiberProblems diagnostics", () => {
  let outDir: string;
  beforeEach(async () => { outDir = await makeTempDir("biber-diagnostics-"); });

  it("dg-c reports the control file version mismatch with its hint", async () => {
    await fs.writeFile(path.join(outDir, "main.blg"), "[0] INFO - This is Biber 2.19\n[5] Biber.pm:1> ERROR - Found biblatex control file version 3.20, expected version 3.19\n");
    expect(await findBiberProblems(FAILED, outDir, "main", "/p/main.tex")).toContainEqual({
      severity: "error",
      message: "Biber: Biber and biblatex versions do not match (control file 3.20, Biber expects 3.19).",
      hint: "Update both from the same TeX Live release: `tlmgr update biber biblatex`.",
      file: "/p/main.tex",
    });
  });

  it("dg-d reports a spawn failure as Biber not being installed", async () => {
    const output = `ERROR - Biber could not run: spawn biber ENOENT\n${FAILED}`;
    expect(await findBiberProblems(output, outDir, "main", "/m.tex")).toContainEqual({
      severity: "error",
      message: "Biber: Biber is not installed.",
      hint: "Install it with `tlmgr install biber` or your system's biber package.",
      file: "/m.tex",
    });
  });

  it("dg-d reports a shell lookup failure as Biber not being installed", async () => {
    const output = `Running 'biber main'\nsh: biber: command not found\n${FAILED}`;
    const problems = await findBiberProblems(output, outDir, "main", "/m.tex");
    expect(problems).toContainEqual({
      severity: "error",
      message: "Biber: Biber is not installed.",
      hint: "Install it with `tlmgr install biber` or your system's biber package.",
      file: "/m.tex",
    });
    expect(problems.map((p) => p.message).join("\n")).not.toContain("see main.blg");
  });

  it("dg-e reports a FATAL line of the .blg", async () => {
    await fs.writeFile(path.join(outDir, "main.blg"), "[0] INFO - This is Biber 2.19\n[7] Biber.pm:99> FATAL - Cannot read control file 'main.bcf'\n");
    const problems = await findBiberProblems(FAILED, outDir, "main", "/m.tex");
    expect(problems.map((p) => p.message)).toContain("Biber: Cannot read control file 'main.bcf'");
    expect(problems.every((p) => p.severity === "error" && p.file === "/m.tex")).toBe(true);
  });

  it("dg-e reports the last Biber output lines with the .blg hint when the .blg has no ERROR or FATAL line", async () => {
    await fs.writeFile(path.join(outDir, "main.blg"), "[0] INFO - This is Biber 2.19\n");
    const output = `Running 'biber main'\nBiber line one\nBiber line two\nBiber line three\nBiber line four\n${FAILED}`;
    const problems = await findBiberProblems(output, outDir, "main", "/m.tex");
    const text = problems.map((p) => p.message).join("\n");
    expect(text).toContain("Biber: Biber line two");
    expect(text).toContain("Biber: Biber line four");
    expect(text).not.toContain("Biber line one");
    expect(text).not.toContain("see main.blg");
    expect(problems.some((p) => p.hint === "The full Biber log is in main.blg.")).toBe(true);
  });

  it("dg-e names the .blg only when there is no text at all", async () => {
    expect(await findBiberProblems(FAILED, outDir, "main", "/m.tex")).toEqual([{ severity: "error", message: "Biber: see main.blg", file: "/m.tex" }]);
  });

  it("dg-e still reports Biber's own error line from the output when the .blg is missing", async () => {
    const output = `ERROR - Biber could not run: boom\n${FAILED}`;
    const problems = await findBiberProblems(output, outDir, "main", "/m.tex");
    expect(problems.map((p) => p.message)).toContain("Biber: Biber could not run: boom");
    expect(problems.map((p) => p.message).join("\n")).not.toContain("see main.blg");
  });

  it("dg-e reports nothing when biber did not fail, whatever the .blg holds", async () => {
    await fs.writeFile(path.join(outDir, "main.blg"), "FATAL - stale\n");
    expect(await findBiberProblems("Latexmk: All targets are up-to-date", outDir, "main", "/m.tex")).toEqual([]);
  });
});
