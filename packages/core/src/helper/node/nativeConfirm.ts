// The native yes/no dialog that asks the user to approve a site pairing: osascript on macOS, PowerShell on Windows, zenity then kdialog on Linux.
// A give-up, a timeout, a failure and a missing dialog tool all count as a refusal. The text travels as argv (or base64 on Windows), never inside a shell string.
// CONTRACT: documents/contracts/helper.md#transport
import { execFile } from "node:child_process";

import { errorCode } from "../../errors/index.js";

/** Runs one program with its arguments. `missing` is true when the program does not exist. */
export type CommandRunner = (file: string, args: readonly string[]) => Promise<{ code: number | null; stdout: string; missing?: boolean }>;

export interface ConfirmText { title: string; message: string; accept: string; refuse: string }

/** The dialog gives up after this long on macOS; the default runner kills a dialog that outlives DIALOG_KILL_MS anywhere. */
const GIVE_UP_SECONDS = 60;
const DIALOG_KILL_MS = 120_000;

const runCommand: CommandRunner = (file, args) => new Promise((resolve) => {
  execFile(file, [...args], { windowsHide: true, maxBuffer: 1024 * 1024, timeout: DIALOG_KILL_MS }, (error, stdout) => {
    resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout: String(stdout), missing: errorCode(error) === "ENOENT" });
  });
});

// `on run argv` receives message, title, refuse and accept as separate arguments, so the text is never part of the script.
const MAC_SCRIPT = [
  "on run argv",
  "set refuse to item 3 of argv",
  "display dialog (item 1 of argv) with title (item 2 of argv) buttons {refuse, item 4 of argv} default button refuse giving up after " + GIVE_UP_SECONDS,
  "end run",
];

function macAttempt(text: ConfirmText): [string, string[]] {
  return ["osascript", [...MAC_SCRIPT.flatMap((line) => ["-e", line]), text.message, text.title, text.refuse, text.accept]];
}

const base64 = (text: string): string => Buffer.from(text, "utf8").toString("base64");

function windowsAttempt(text: ConfirmText): [string, string[]] {
  const decode = (value: string): string => `[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${base64(value)}'))`;
  const script = [
    "Add-Type -AssemblyName System.Windows.Forms",
    `$result = [System.Windows.Forms.MessageBox]::Show(${decode(text.message)}, ${decode(text.title)}, 'YesNo', 'Question', 'Button2')`,
    "[Console]::Out.Write($result)",
  ].join("; ");
  return ["powershell.exe", ["-NoProfile", "-STA", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")]];
}

const linuxAttempts = (text: ConfirmText): Array<[string, string[]]> => [
  ["zenity", ["--question", "--no-markup", `--title=${text.title}`, `--text=${text.message}`, `--ok-label=${text.accept}`, `--cancel-label=${text.refuse}`, `--timeout=${GIVE_UP_SECONDS}`]],
  ["kdialog", ["--yesno", text.message, "--title", text.title, "--yes-label", text.accept, "--no-label", text.refuse]],
];

/** Whether the tool's answer is the accept answer. */
function accepted(platform: NodeJS.Platform, text: ConfirmText, result: { code: number | null; stdout: string }): boolean {
  if (platform === "darwin") {
    const answer = /^button returned:(.*?)(?:, gave up:(true|false))?\s*$/s.exec(result.stdout);
    return result.code === 0 && answer !== null && answer[2] !== "true" && answer[1] === text.accept;
  }
  if (platform === "win32") { return result.code === 0 && ["Yes", "OK"].includes(result.stdout.trim()); }
  return result.code === 0;
}

/** True only when the user pressed the accept button; false on refusal, give-up, failure or when the system has no dialog tool. */
export async function confirmNative(text: ConfirmText, run: CommandRunner = runCommand, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  const attempts = platform === "darwin" ? [macAttempt(text)] : platform === "win32" ? [windowsAttempt(text)] : linuxAttempts(text);
  for (const [file, args] of attempts) {
    const result = await run(file, args);
    if (result.missing) { continue; }
    return accepted(platform, text, result);
  }
  return false;
}
