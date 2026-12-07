// Tests for the Helper's login item per OS (LaunchAgent, HKCU Run value, XDG autostart) over a fake fs, runner and registry.
import type { NativeHostEnv } from "@labshelf/core/nativeHost/node";
import { LOGIN_ITEM_LABEL, loginItemFile, removeLoginItem, writeLoginItem } from "../../../src/helper/nativeHost/loginItem";
import { createFakeRegistry, fakeDeps } from "./registrationFakes";

const logger = { log: async () => undefined } as unknown as NativeHostEnv["logger"];
const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";

describe("writeLoginItem", () => {
  it("4.1a macOS: writes a LaunchAgent plist with RunAtLoad that runs the binary with --serve", async () => {
    const env: NativeHostEnv = { home: "/Users/ada", platform: "darwin", logger };
    const deps = fakeDeps(env.home);
    const binary = "/Users/ada/Library/Application Support/LabShelf Helper/bin/labshelf-helper";

    await writeLoginItem(env, binary, deps);

    const file = `/Users/ada/Library/LaunchAgents/${LOGIN_ITEM_LABEL}.plist`;
    expect(loginItemFile(env, deps)).toBe(file);
    const plist = deps.fs.files.get(file)?.text ?? "";
    expect(plist).toContain(`<key>Label</key><string>${LOGIN_ITEM_LABEL}</string>`);
    expect(plist).toMatch(/<key>ProgramArguments<\/key>\s*<array>\s*<string>\/Users\/ada\/Library\/Application Support\/LabShelf Helper\/bin\/labshelf-helper<\/string>\s*<string>--serve<\/string>\s*<\/array>/);
    expect(plist).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/);
    expect(plist).toContain("<string>Aqua</string>");
  });

  it("4.1a macOS: escapes the binary path for XML", async () => {
    const env: NativeHostEnv = { home: "/Users/a&b", platform: "darwin", logger };
    const deps = fakeDeps(env.home);

    await writeLoginItem(env, "/Users/a&b/bin/labshelf-helper", deps);

    expect(deps.fs.files.get(loginItemFile(env, deps) ?? "")?.text).toContain("<string>/Users/a&amp;b/bin/labshelf-helper</string>");
  });

  it("4.1a Windows: sets the HKCU Run value to the quoted binary with --serve", async () => {
    const registry = createFakeRegistry();
    const env: NativeHostEnv = { home: "C:\\Users\\ada", platform: "win32", logger, registry };
    const deps = fakeDeps(env.home);
    const binary = "C:\\Users\\ada\\AppData\\Local\\LabShelf Helper\\bin\\labshelf-helper.exe";

    await writeLoginItem(env, binary, deps);

    expect(registry.values.get(`${RUN_KEY}\\LabShelf Helper`)).toBe(`"${binary}" --serve`);
    expect(deps.fs.files.size).toBe(0);
  });

  it("4.1a Linux: writes an XDG autostart .desktop entry under the config home that runs --serve", async () => {
    const env: NativeHostEnv = { home: "/home/ada", platform: "linux", logger };
    const deps = fakeDeps(env.home);

    await writeLoginItem(env, "/home/ada/.local/share/labshelf-helper/bin/labshelf-helper", deps);

    const file = "/home/ada/.config/autostart/labshelf-helper.desktop";
    expect(loginItemFile(env, deps)).toBe(file);
    const entry = deps.fs.files.get(file)?.text ?? "";
    expect(entry).toContain("[Desktop Entry]");
    expect(entry).toContain("Type=Application");
    expect(entry).toContain('Exec="/home/ada/.local/share/labshelf-helper/bin/labshelf-helper" --serve');
  });

  it("4.1a Linux: honours XDG_CONFIG_HOME and quotes special characters in Exec", async () => {
    const env: NativeHostEnv = { home: "/home/ada", platform: "linux", logger, configHome: "/xdg/config" };
    const deps = fakeDeps(env.home);

    await writeLoginItem(env, "/opt/50% $off/labshelf-helper", deps);

    const entry = deps.fs.files.get("/xdg/config/autostart/labshelf-helper.desktop")?.text ?? "";
    expect(entry).toContain('Exec="/opt/50%% \\\\$off/labshelf-helper" --serve');
  });
});

describe("removeLoginItem", () => {
  it("4.1a macOS: boots the agent out and deletes the plist it wrote", async () => {
    const env: NativeHostEnv = { home: "/Users/ada", platform: "darwin", logger };
    const deps = fakeDeps(env.home);
    const binary = "/Users/ada/bin/labshelf-helper";
    await writeLoginItem(env, binary, deps);

    await removeLoginItem(env, binary, deps);

    expect(deps.fs.files.size).toBe(0);
    expect(deps.run.runs).toContainEqual({ file: "launchctl", args: ["bootout", `gui/501/${LOGIN_ITEM_LABEL}`] });
  });

  it("4.1a macOS: keeps a plist that runs another install", async () => {
    const env: NativeHostEnv = { home: "/Users/ada", platform: "darwin", logger };
    const deps = fakeDeps(env.home);
    await writeLoginItem(env, "/elsewhere/labshelf-helper", deps);

    await removeLoginItem(env, "/Users/ada/bin/labshelf-helper", deps);

    expect(deps.fs.files.size).toBe(1);
    expect(deps.run.runs).toEqual([]);
  });

  it("4.1a Windows: deletes the Run value it wrote and keeps one of another install", async () => {
    const registry = createFakeRegistry();
    const env: NativeHostEnv = { home: "C:\\Users\\ada", platform: "win32", logger, registry };
    const deps = fakeDeps(env.home);
    await writeLoginItem(env, "C:\\other\\labshelf-helper.exe", deps);
    await removeLoginItem(env, "C:\\mine\\labshelf-helper.exe", deps);
    expect(registry.values.size).toBe(1);

    await writeLoginItem(env, "C:\\mine\\labshelf-helper.exe", deps);
    await removeLoginItem(env, "C:\\mine\\labshelf-helper.exe", deps);

    expect(registry.values.size).toBe(0);
  });

  it("4.1a Linux: deletes the autostart entry it wrote, and succeeds when there is none", async () => {
    const env: NativeHostEnv = { home: "/home/ada", platform: "linux", logger };
    const deps = fakeDeps(env.home);
    const binary = "/home/ada/bin/labshelf-helper";
    await removeLoginItem(env, binary, deps);
    await writeLoginItem(env, binary, deps);

    await removeLoginItem(env, binary, deps);

    expect(deps.fs.files.size).toBe(0);
  });
});
