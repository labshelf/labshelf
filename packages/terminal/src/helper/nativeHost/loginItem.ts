// Writes and removes the standalone Helper's per-user login item that runs `--serve` after login: a LaunchAgent plist on macOS,
// an HKCU Run value on Windows and an XDG autostart .desktop entry on Linux. Also declares the injected file system and command
// runner the registration steps share, so tests run on any OS without touching the real home, registry or launchd.
import { promises as fs } from "node:fs";
import * as path from "node:path";

import { ensureRegistry, runSystemCommand, type CommandRunner, type NativeHostEnv } from "@labshelf/core/nativeHost/node";

/** The file operations registration needs; tests pass an in-memory one. */
export interface RegistrationFs {
  mkdir(dir: string, options: { recursive: true }): Promise<unknown>;
  writeFile(file: string, text: string, options?: { mode?: number }): Promise<void>;
  /** Rejects with code ENOENT when the file is missing. */
  readFile(file: string, encoding: "utf8"): Promise<string>;
  rm(target: string, options: { recursive: true; force: true }): Promise<void>;
}

export type { CommandRunner };
type CommandResult = Awaited<ReturnType<CommandRunner>>;

export interface RegistrationDeps {
  fs: RegistrationFs;
  run: CommandRunner;
  /** `$XDG_DATA_HOME` or `~/.local/share`; Linux URL handlers live in its applications/ folder. */
  dataHome: string;
  /** The user id whose launchd GUI domain holds the LaunchAgent. */
  uid: number;
}

export const nodeRegistrationFs: RegistrationFs = {
  mkdir: (dir, options) => fs.mkdir(dir, options),
  writeFile: (file, text, options) => fs.writeFile(file, text, options?.mode === undefined ? undefined : { mode: options.mode }),
  readFile: (file, encoding) => fs.readFile(file, encoding),
  rm: (target, options) => fs.rm(target, options),
};

/** The machine's registration dependencies; the paths come from the environment, as the native-host env's do. */
export function systemRegistrationDeps(env: NativeHostEnv): RegistrationDeps {
  return {
    fs: nodeRegistrationFs,
    run: runSystemCommand,
    dataHome: process.env["XDG_DATA_HOME"] || path.posix.join(env.home, ".local", "share"),
    uid: process.getuid?.() ?? 0,
  };
}

/** The LaunchAgent label; also the Helper's native host name and macOS package id. */
export const LOGIN_ITEM_LABEL = "dev.labshelf.helper";
/** The HKCU Run value name. */
const LOGIN_ITEM_NAME = "LabShelf Helper";
const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const AUTOSTART_FILE = "labshelf-helper.desktop";
export const SERVE_ARG = "--serve";

export const escapeXml = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c] ?? c);

/** One Exec argument of a .desktop entry: double-quoted with the reserved characters escaped, then escaped again as a string value. */
export const desktopExecArg = (arg: string): string =>
  `"${arg.replace(/[\\"`$]/g, (c) => `\\${c}`)}"`.replace(/\\/g, "\\\\").replace(/%/g, "%%");

/** Reads a file this registration may have written; undefined when it is missing. */
export async function readOwned(deps: RegistrationDeps, file: string): Promise<string | undefined> {
  return deps.fs.readFile(file, "utf8").catch((error: unknown) => {
    if ((error as { code?: unknown }).code === "ENOENT") return undefined;
    throw error;
  });
}

/** Writes `text` to `file`, creating its folder. */
export async function writeText(deps: RegistrationDeps, file: string, text: string, mode?: number): Promise<void> {
  await deps.fs.mkdir(path.posix.dirname(file), { recursive: true });
  await deps.fs.writeFile(file, text, mode === undefined ? undefined : { mode });
}

/** Where the login item file lives; undefined on Windows, where it is a registry value. */
export function loginItemFile(env: NativeHostEnv, deps: RegistrationDeps): string | undefined {
  void deps;
  if (env.platform === "darwin") return path.posix.join(env.home, "Library", "LaunchAgents", `${LOGIN_ITEM_LABEL}.plist`);
  if (env.platform === "win32") return undefined;
  return path.posix.join(env.configHome ?? path.posix.join(env.home, ".config"), "autostart", AUTOSTART_FILE);
}

// LimitLoadToSessionType Aqua gives the pairing confirm dialog a GUI session; KeepAlive restarts only after a crash.
function launchAgentPlist(binaryPath: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LOGIN_ITEM_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(binaryPath)}</string>
    <string>${SERVE_ARG}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict><key>SuccessfulExit</key><false/></dict>
  <key>ProcessType</key><string>Interactive</string>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
</dict>
</plist>
`;
}

function autostartEntry(binaryPath: string): string {
  return `[Desktop Entry]
Type=Application
Name=LabShelf Helper
Comment=Lets the LabShelf website reach your library folder and build projects
Exec=${desktopExecArg(binaryPath)} ${SERVE_ARG}
Terminal=false
NoDisplay=true
X-GNOME-Autostart-enabled=true
`;
}

const runValue = (binaryPath: string): string => `"${binaryPath}" ${SERVE_ARG}`;

async function reg(env: NativeHostEnv, args: readonly string[]): Promise<CommandResult> {
  return ensureRegistry(env)(args);
}

/** Writes the login item; throws when it could not be written. The installer loads the LaunchAgent; this only writes it. */
export async function writeLoginItem(env: NativeHostEnv, binaryPath: string, deps: RegistrationDeps): Promise<void> {
  if (env.platform === "win32") {
    const { exitCode, stderr } = await reg(env, ["add", RUN_KEY, "/v", LOGIN_ITEM_NAME, "/t", "REG_SZ", "/d", runValue(binaryPath), "/f"]);
    if (exitCode !== 0) throw new Error(`reg add ${RUN_KEY} exited with ${exitCode}: ${stderr.trim()}`);
    return;
  }
  const file = loginItemFile(env, deps) as string;
  await writeText(deps, file, env.platform === "darwin" ? launchAgentPlist(binaryPath) : autostartEntry(binaryPath));
}

/** Removes the login item when it runs this binary; one of another install stays. On macOS the running agent is booted out first. */
export async function removeLoginItem(env: NativeHostEnv, binaryPath: string, deps: RegistrationDeps): Promise<void> {
  if (env.platform === "win32") {
    const query = await reg(env, ["query", RUN_KEY, "/v", LOGIN_ITEM_NAME]);
    if (query.exitCode !== 0 || !query.stdout.toLowerCase().includes(binaryPath.toLowerCase())) return;
    const { exitCode, stderr } = await reg(env, ["delete", RUN_KEY, "/v", LOGIN_ITEM_NAME, "/f"]);
    if (exitCode !== 0) throw new Error(`reg delete ${RUN_KEY} exited with ${exitCode}: ${stderr.trim()}`);
    return;
  }
  const file = loginItemFile(env, deps) as string;
  const text = await readOwned(deps, file);
  const owned = env.platform === "darwin" ? escapeXml(binaryPath) : desktopExecArg(binaryPath);
  if (text === undefined || !text.includes(owned)) return;
  // A bootout of an agent that is not loaded fails; the file still goes.
  if (env.platform === "darwin") await deps.run("launchctl", ["bootout", `gui/${deps.uid}/${LOGIN_ITEM_LABEL}`]);
  await deps.fs.rm(file, { recursive: true, force: true });
}
