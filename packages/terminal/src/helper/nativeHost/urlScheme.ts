// Writes and removes the standalone Helper's labshelf:// handler, which only starts the Helper: on macOS an LSUIElement .app bundle
// beside the binary whose executable runs it with --serve (the URL arrives as an Apple Event, never as an argument), on Windows the
// HKCU\Software\Classes\labshelf class, on Linux an x-scheme-handler/labshelf .desktop entry made the default with xdg-mime.
import * as path from "node:path";

import { ensureRegistry, type NativeHostEnv } from "@labshelf/core/nativeHost/node";

import { desktopExecArg, escapeXml, readOwned, SERVE_ARG, writeText, type RegistrationDeps } from "./loginItem.js";

const URL_SCHEME = "labshelf";
export const LSREGISTER = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
const APP_NAME = "LabShelf Helper.app";
const APP_EXECUTABLE = "labshelf-helper-launch";
const APP_BUNDLE_ID = "dev.labshelf.helper.launcher";
const CLASS_KEY = `HKCU\\Software\\Classes\\${URL_SCHEME}`;
const COMMAND_KEY = `${CLASS_KEY}\\shell\\open\\command`;
const HANDLER_FILE = "labshelf-helper.desktop";
const MIME_TYPE = `x-scheme-handler/${URL_SCHEME}`;

/** The macOS handler bundle, beside the binary in bin/ so --uninstall removes it with the folder. */
export function urlHandlerAppPath(env: NativeHostEnv, binaryPath: string): string {
  void env;
  return path.posix.join(path.posix.dirname(binaryPath), APP_NAME);
}

const shellQuote = (arg: string): string => `'${arg.replace(/'/g, "'\\''")}'`;

function infoPlist(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>${APP_BUNDLE_ID}</string>
  <key>CFBundleName</key><string>LabShelf Helper</string>
  <key>CFBundleExecutable</key><string>${APP_EXECUTABLE}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSUIElement</key>
  <true/>
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key><string>${escapeXml("LabShelf Helper")}</string>
      <key>CFBundleURLSchemes</key>
      <array>
        <string>${URL_SCHEME}</string>
      </array>
    </dict>
  </array>
</dict>
</plist>
`;
}

const launcherScript = (binaryPath: string): string => `#!/bin/sh\nexec ${shellQuote(binaryPath)} ${SERVE_ARG}\n`;

function handlerEntry(binaryPath: string): string {
  return `[Desktop Entry]
Type=Application
Name=LabShelf Helper
Exec=${desktopExecArg(binaryPath)} %u
MimeType=${MIME_TYPE};
Terminal=false
NoDisplay=true
`;
}

const handlerFile = (deps: RegistrationDeps): string => path.posix.join(deps.dataHome, "applications", HANDLER_FILE);

async function regOrThrow(env: NativeHostEnv, args: readonly string[]): Promise<void> {
  const { exitCode, stderr } = await ensureRegistry(env)(args);
  if (exitCode !== 0) throw new Error(`reg ${args[0]} ${args[1]} exited with ${exitCode}: ${stderr.trim()}`);
}

/** Writes and registers the handler; throws when a step failed. */
export async function writeUrlHandler(env: NativeHostEnv, binaryPath: string, deps: RegistrationDeps): Promise<void> {
  if (env.platform === "win32") {
    await regOrThrow(env, ["add", CLASS_KEY, "/ve", "/d", "URL:LabShelf Helper", "/f"]);
    await regOrThrow(env, ["add", CLASS_KEY, "/v", "URL Protocol", "/d", "", "/f"]);
    // The URL arrives as the argument, which the Helper reads as a serve launch.
    await regOrThrow(env, ["add", COMMAND_KEY, "/ve", "/d", `"${binaryPath}" "%1"`, "/f"]);
    return;
  }
  if (env.platform === "darwin") {
    const app = urlHandlerAppPath(env, binaryPath);
    await deps.fs.rm(app, { recursive: true, force: true });
    await writeText(deps, path.posix.join(app, "Contents", "Info.plist"), infoPlist());
    await writeText(deps, path.posix.join(app, "Contents", "MacOS", APP_EXECUTABLE), launcherScript(binaryPath), 0o755);
    const { exitCode, stderr } = await deps.run(LSREGISTER, ["-f", app]);
    if (exitCode !== 0) throw new Error(`lsregister -f exited with ${exitCode}: ${stderr.trim()}`);
    return;
  }
  const file = handlerFile(deps);
  await writeText(deps, file, handlerEntry(binaryPath));
  const { exitCode, stderr } = await deps.run("xdg-mime", ["default", HANDLER_FILE, MIME_TYPE]);
  // Desktops without the database still find the handler through xdg-mime's default.
  await deps.run("update-desktop-database", [path.posix.dirname(file)]);
  if (exitCode !== 0) throw new Error(`xdg-mime default exited with ${exitCode}: ${stderr.trim()}`);
}

/** Removes the handler when it starts this binary; one of another install stays. */
export async function removeUrlHandler(env: NativeHostEnv, binaryPath: string, deps: RegistrationDeps): Promise<void> {
  if (env.platform === "win32") {
    const query = await ensureRegistry(env)(["query", COMMAND_KEY, "/ve"]);
    if (query.exitCode !== 0 || !query.stdout.toLowerCase().includes(binaryPath.toLowerCase())) return;
    await regOrThrow(env, ["delete", CLASS_KEY, "/f"]);
    return;
  }
  if (env.platform === "darwin") {
    const app = urlHandlerAppPath(env, binaryPath);
    const launcher = await readOwned(deps, path.posix.join(app, "Contents", "MacOS", APP_EXECUTABLE));
    if (launcher === undefined || !launcher.includes(shellQuote(binaryPath))) return;
    // INVARIANT: unregister before deleting, or Launch Services keeps the scheme on a bundle that is gone.
    await deps.run(LSREGISTER, ["-u", app]);
    await deps.fs.rm(app, { recursive: true, force: true });
    return;
  }
  const file = handlerFile(deps);
  const text = await readOwned(deps, file);
  if (text === undefined || !text.includes(desktopExecArg(binaryPath))) return;
  await deps.fs.rm(file, { recursive: true, force: true });
  await deps.run("update-desktop-database", [path.posix.dirname(file)]);
}
