/** Pins the native pairing dialog (helper.md#transport): the per-OS argv, accept only on the accept answer, refusal on give-up, failure or no tool. */
import { confirmNative, type CommandRunner } from "../../../src/helper/node/nativeConfirm";

const TEXT = { title: "LabShelf Helper", message: 'Allow "x"; $(rm -rf ~) `id`?', accept: "Allow", refuse: "Don't allow" };

type Result = Awaited<ReturnType<CommandRunner>>;
const ok = (stdout = ""): Result => ({ code: 0, stdout });
const missing: Result = { code: 1, stdout: "", missing: true };

function recorder(answers: Result[]): { run: CommandRunner; calls: Array<{ file: string; args: readonly string[] }> } {
  const calls: Array<{ file: string; args: readonly string[] }> = [];
  const run: CommandRunner = async (file, args) => { calls.push({ file, args }); return answers.shift() ?? missing; };
  return { run, calls };
}

const decodePowerShell = (args: readonly string[]): string => Buffer.from(args[args.indexOf("-EncodedCommand") + 1]!, "base64").toString("utf16le");

describe("confirmNative on macOS", () => {
  it("2.2a passes the text as osascript argv, never inside the script, and accepts only the accept button", async () => {
    const { run, calls } = recorder([ok("button returned:Allow, gave up:false\n")]);
    await expect(confirmNative(TEXT, run, "darwin")).resolves.toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.file).toBe("osascript");
    const { args } = calls[0]!;
    expect(args.slice(-4)).toEqual([TEXT.message, TEXT.title, TEXT.refuse, TEXT.accept]);
    const script = args.filter((arg, index) => args[index - 1] === "-e").join("\n");
    expect(script).not.toContain("rm -rf");
    expect(script).toContain("giving up after");
  });

  it("2.2a refuses the refuse button, a give-up, a failure and an answer it does not know", async () => {
    for (const answer of [ok("button returned:Don't allow, gave up:false"), ok("button returned:Allow, gave up:true"), { code: 1, stdout: "" }, ok("")]) {
      await expect(confirmNative(TEXT, recorder([answer]).run, "darwin")).resolves.toBe(false);
    }
  });

  it("2.2a refuses when osascript is missing", async () => {
    await expect(confirmNative(TEXT, recorder([missing]).run, "darwin")).resolves.toBe(false);
  });
});

describe("confirmNative on Windows", () => {
  it("2.2a runs a PowerShell MessageBox with the text encoded, and accepts Yes", async () => {
    const { run, calls } = recorder([ok("Yes\r\n")]);
    await expect(confirmNative(TEXT, run, "win32")).resolves.toBe(true);
    expect(calls[0]!.file).toBe("powershell.exe");
    expect(calls[0]!.args).toEqual(expect.arrayContaining(["-NoProfile", "-STA", "-EncodedCommand"]));
    const script = decodePowerShell(calls[0]!.args);
    expect(script).toContain("MessageBox");
    expect(script).not.toContain("rm -rf");
    for (const part of [TEXT.title, TEXT.message]) { expect(script).toContain(Buffer.from(part, "utf8").toString("base64")); }
  });

  it("2.2a accepts OK, refuses No, and refuses on failure or when PowerShell is missing", async () => {
    await expect(confirmNative(TEXT, recorder([ok("OK")]).run, "win32")).resolves.toBe(true);
    await expect(confirmNative(TEXT, recorder([ok("No")]).run, "win32")).resolves.toBe(false);
    await expect(confirmNative(TEXT, recorder([{ code: 1, stdout: "Yes" }]).run, "win32")).resolves.toBe(false);
    await expect(confirmNative(TEXT, recorder([missing]).run, "win32")).resolves.toBe(false);
  });
});

describe("confirmNative on Linux", () => {
  it("2.2a asks zenity with the text as separate argv and accepts exit 0", async () => {
    const { run, calls } = recorder([ok()]);
    await expect(confirmNative(TEXT, run, "linux")).resolves.toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.file).toBe("zenity");
    expect(calls[0]!.args).toEqual(expect.arrayContaining(["--question", `--title=${TEXT.title}`, `--text=${TEXT.message}`, `--ok-label=${TEXT.accept}`, `--cancel-label=${TEXT.refuse}`]));
  });

  it("2.2a refuses when zenity answers no, without falling through to kdialog", async () => {
    const { run, calls } = recorder([{ code: 1, stdout: "" }]);
    await expect(confirmNative(TEXT, run, "linux")).resolves.toBe(false);
    expect(calls.map((call) => call.file)).toEqual(["zenity"]);
  });

  it("2.2a falls back to kdialog when zenity is missing", async () => {
    const { run, calls } = recorder([missing, ok()]);
    await expect(confirmNative(TEXT, run, "linux")).resolves.toBe(true);
    expect(calls.map((call) => call.file)).toEqual(["zenity", "kdialog"]);
    expect(calls[1]!.args).toEqual(expect.arrayContaining(["--yesno", TEXT.message, "--title", TEXT.title, "--yes-label", TEXT.accept, "--no-label", TEXT.refuse]));
  });

  it("2.2a refuses when no dialog tool is found", async () => {
    const { run, calls } = recorder([missing, missing]);
    await expect(confirmNative(TEXT, run, "linux")).resolves.toBe(false);
    expect(calls).toHaveLength(2);
  });
});
