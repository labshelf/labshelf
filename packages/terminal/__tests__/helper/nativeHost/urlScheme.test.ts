// Tests for the labshelf:// handler per OS (macOS .app bundle, HKCU class, x-scheme-handler .desktop) over a fake fs, runner and registry.
import type { NativeHostEnv } from "@labshelf/core/nativeHost/node";
import { LSREGISTER, removeUrlHandler, urlHandlerAppPath, writeUrlHandler } from "../../../src/helper/nativeHost/urlScheme";
import { createFakeRegistry, fakeDeps } from "./registrationFakes";

const logger = { log: async () => undefined } as unknown as NativeHostEnv["logger"];
const CLASS_KEY = "HKCU\\Software\\Classes\\labshelf";

describe("writeUrlHandler", () => {
  it("4.1a macOS: writes an LSUIElement .app bundle claiming labshelf whose executable runs the binary with --serve, and registers it", async () => {
    const env: NativeHostEnv = { home: "/Users/ada", platform: "darwin", logger };
    const deps = fakeDeps(env.home);
    const binary = "/Users/ada/Library/Application Support/LabShelf Helper/bin/labshelf-helper";

    await writeUrlHandler(env, binary, deps);

    const app = urlHandlerAppPath(env, binary);
    expect(app).toBe("/Users/ada/Library/Application Support/LabShelf Helper/bin/LabShelf Helper.app");
    const info = deps.fs.files.get(`${app}/Contents/Info.plist`)?.text ?? "";
    expect(info).toMatch(/<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>labshelf<\/string>\s*<\/array>/);
    expect(info).toMatch(/<key>LSUIElement<\/key>\s*<true\/>/);
    const executable = /<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/.exec(info)?.[1] ?? "";
    const launcher = deps.fs.files.get(`${app}/Contents/MacOS/${executable}`);
    expect(launcher?.mode).toBe(0o755);
    expect(launcher?.text).toMatch(/^#!\/bin\/sh\n/);
    expect(launcher?.text).toContain(`exec '${binary}' --serve`);
    expect(deps.run.runs).toEqual([{ file: LSREGISTER, args: ["-f", app] }]);
  });

  it("4.1a macOS: fails when Launch Services refuses the bundle", async () => {
    const env: NativeHostEnv = { home: "/Users/ada", platform: "darwin", logger };
    const deps = fakeDeps(env.home);
    deps.run = Object.assign(async () => ({ exitCode: 1, stdout: "", stderr: "no" }), { runs: [] });

    await expect(writeUrlHandler(env, "/Users/ada/bin/labshelf-helper", deps)).rejects.toThrow();
  });

  it("4.1a Windows: writes the HKCU labshelf class with URL Protocol and an open command that passes the URL", async () => {
    const registry = createFakeRegistry();
    const env: NativeHostEnv = { home: "C:\\Users\\ada", platform: "win32", logger, registry };
    const deps = fakeDeps(env.home);
    const binary = "C:\\Users\\ada\\AppData\\Local\\LabShelf Helper\\bin\\labshelf-helper.exe";

    await writeUrlHandler(env, binary, deps);

    expect(registry.values.get(`${CLASS_KEY}\\URL Protocol`)).toBe("");
    expect(registry.values.get(`${CLASS_KEY}\\(Default)`)).toMatch(/^URL:/);
    expect(registry.values.get(`${CLASS_KEY}\\shell\\open\\command\\(Default)`)).toBe(`"${binary}" "%1"`);
  });

  it("4.1a Linux: writes an x-scheme-handler/labshelf .desktop under the data home and makes it the default with xdg-mime", async () => {
    const env: NativeHostEnv = { home: "/home/ada", platform: "linux", logger };
    const deps = fakeDeps(env.home);
    const binary = "/home/ada/.local/share/labshelf-helper/bin/labshelf-helper";

    await writeUrlHandler(env, binary, deps);

    const entry = deps.fs.files.get("/home/ada/.local/share/applications/labshelf-helper.desktop")?.text ?? "";
    expect(entry).toContain("MimeType=x-scheme-handler/labshelf;");
    expect(entry).toContain(`Exec="${binary}" %u`);
    expect(deps.run.runs).toContainEqual({ file: "xdg-mime", args: ["default", "labshelf-helper.desktop", "x-scheme-handler/labshelf"] });
  });
});

describe("removeUrlHandler", () => {
  it("4.1a macOS: unregisters and deletes the bundle it wrote", async () => {
    const env: NativeHostEnv = { home: "/Users/ada", platform: "darwin", logger };
    const deps = fakeDeps(env.home);
    const binary = "/Users/ada/bin/labshelf-helper";
    await writeUrlHandler(env, binary, deps);

    await removeUrlHandler(env, binary, deps);

    expect(deps.fs.files.size).toBe(0);
    expect(deps.run.runs).toContainEqual({ file: LSREGISTER, args: ["-u", urlHandlerAppPath(env, binary)] });
  });

  it("4.1a Windows: deletes the class it wrote and keeps one that opens another install", async () => {
    const registry = createFakeRegistry();
    const env: NativeHostEnv = { home: "C:\\Users\\ada", platform: "win32", logger, registry };
    const deps = fakeDeps(env.home);
    await writeUrlHandler(env, "C:\\other\\labshelf-helper.exe", deps);
    await removeUrlHandler(env, "C:\\mine\\labshelf-helper.exe", deps);
    expect(registry.values.size).toBe(3);

    await writeUrlHandler(env, "C:\\mine\\labshelf-helper.exe", deps);
    await removeUrlHandler(env, "C:\\mine\\labshelf-helper.exe", deps);

    expect(registry.values.size).toBe(0);
  });

  it("4.1a Linux: deletes the handler entry it wrote, and succeeds when there is none", async () => {
    const env: NativeHostEnv = { home: "/home/ada", platform: "linux", logger };
    const deps = fakeDeps(env.home);
    const binary = "/home/ada/bin/labshelf-helper";
    await removeUrlHandler(env, binary, deps);
    await writeUrlHandler(env, binary, deps);

    await removeUrlHandler(env, binary, deps);

    expect(deps.fs.files.size).toBe(0);
  });
});
