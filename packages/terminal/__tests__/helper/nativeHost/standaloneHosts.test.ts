// Tests for the standalone helper's --register, --unregister and --uninstall over a scratch home: the login item and the labshelf://
// handler are written and removed, and the retired native-messaging manifests and bridge name are cleaned up.
import * as fs from "node:fs/promises";
import * as path from "node:path";

import { BRIDGE_HOST_SPEC, HELPER_HOST_SPEC, installNativeHost, type NativeHostEnv } from "@labshelf/core/nativeHost/node";
import { createBridgeShim, registerStandaloneHosts, uninstallStandaloneHelper, uninstallStandaloneHosts } from "../../../src/helper/nativeHost";
import { nodeRegistrationFs, type RegistrationDeps } from "../../../src/helper/nativeHost/loginItem";
import { makeTempDir } from "../../fixtures/library";
import { createFakeRunner } from "./registrationFakes";

const logger = { log: async () => undefined, error: async () => undefined } as unknown as NativeHostEnv["logger"];

async function setup() {
  const home = await makeTempDir();
  await fs.mkdir(path.join(home, ".config", "google-chrome"), { recursive: true });
  await fs.mkdir(path.join(home, ".mozilla"), { recursive: true });
  const dataDir = path.join(home, ".local", "share", "labshelf-helper");
  const binDir = path.join(dataDir, "bin");
  await fs.mkdir(binDir, { recursive: true });
  const binary = path.join(binDir, "labshelf-helper");
  await fs.writeFile(binary, "binary", { mode: 0o755 });
  const manifest = (host: string): string => path.join(home, ".config", "google-chrome", "NativeMessagingHosts", `${host}.json`);
  const run = createFakeRunner();
  const deps: RegistrationDeps = { fs: nodeRegistrationFs, run, dataHome: path.join(home, ".local", "share"), uid: 501 };
  const env: NativeHostEnv = { home, platform: "linux", logger };
  return {
    env, deps, run, dataDir, binary, manifest,
    bridge: path.join(binDir, "labshelf-bridge"),
    autostart: path.join(home, ".config", "autostart", "labshelf-helper.desktop"),
    handler: path.join(home, ".local", "share", "applications", "labshelf-helper.desktop"),
  };
}

const exists = (file: string): Promise<boolean> => fs.lstat(file).then(() => true, () => false);

async function installOldHosts(env: NativeHostEnv, binary: string, bridge: string): Promise<void> {
  await installNativeHost(env, HELPER_HOST_SPEC, { kind: "binary", path: binary });
  await installNativeHost(env, BRIDGE_HOST_SPEC, { kind: "binary", path: bridge });
  await fs.symlink("labshelf-helper", bridge);
}

describe("registerStandaloneHosts", () => {
  it("4.1a writes the login item and the labshelf:// handler at the binary and removes the old native-messaging manifests and bridge name", async () => {
    const { env, deps, binary, bridge, manifest, autostart, handler } = await setup();
    await installOldHosts(env, binary, bridge);

    expect(await registerStandaloneHosts(env, binary, deps)).toBe(0);

    expect(await fs.readFile(autostart, "utf8")).toContain(`Exec="${binary}" --serve`);
    expect(await fs.readFile(handler, "utf8")).toContain(`Exec="${binary}" %u`);
    expect(await exists(manifest(HELPER_HOST_SPEC.hostName))).toBe(false);
    expect(await exists(manifest(BRIDGE_HOST_SPEC.hostName))).toBe(false);
    expect(await exists(path.join(env.home, ".mozilla", "native-messaging-hosts", `${HELPER_HOST_SPEC.hostName}.json`))).toBe(false);
    expect(await exists(bridge)).toBe(false);
    expect(await exists(binary)).toBe(true);
  });

  it("4.1a succeeds without any browser and is repeatable", async () => {
    const { env, deps, binary, autostart } = await setup();
    await fs.rm(path.join(env.home, ".config", "google-chrome"), { recursive: true });
    await fs.rm(path.join(env.home, ".mozilla"), { recursive: true });

    expect(await registerStandaloneHosts(env, binary, deps)).toBe(0);
    expect(await registerStandaloneHosts(env, binary, deps)).toBe(0);

    expect(await exists(autostart)).toBe(true);
  });

  it("4.1a returns 1 when the handler cannot be made the default", async () => {
    const { env, deps, binary } = await setup();

    expect(await registerStandaloneHosts(env, binary, { ...deps, run: createFakeRunner(1) })).toBe(1);
  });

  it("4.1a keeps a manifest that points at another install", async () => {
    const { env, deps, binary, manifest } = await setup();
    await installNativeHost(env, BRIDGE_HOST_SPEC, { kind: "binary", path: "/elsewhere/labshelf-bridge" });

    await registerStandaloneHosts(env, binary, deps);

    expect((JSON.parse(await fs.readFile(manifest(BRIDGE_HOST_SPEC.hostName), "utf8")) as { path: string }).path).toBe("/elsewhere/labshelf-bridge");
  });
});

describe("uninstallStandaloneHosts", () => {
  it("4.1a removes the login item, the handler and any old manifests but keeps the binary", async () => {
    const { env, deps, binary, bridge, manifest, autostart, handler } = await setup();
    await registerStandaloneHosts(env, binary, deps);
    await installOldHosts(env, binary, bridge);

    expect(await uninstallStandaloneHosts(env, binary, deps)).toBe(0);

    expect(await exists(autostart)).toBe(false);
    expect(await exists(handler)).toBe(false);
    expect(await exists(manifest(HELPER_HOST_SPEC.hostName))).toBe(false);
    expect(await exists(bridge)).toBe(false);
    expect(await exists(binary)).toBe(true);
  });
});

describe("uninstallStandaloneHelper", () => {
  it("4.1a removes the registration and bin/, and the site pairings and folders only on request", async () => {
    const { env, deps, binary, dataDir, autostart } = await setup();
    const pairings = path.join(dataDir, "site-pairings.json");
    const folders = path.join(dataDir, "site-folders.json");
    await fs.writeFile(pairings, "{}");
    await fs.writeFile(folders, "{}");
    await registerStandaloneHosts(env, binary, deps);

    expect(await uninstallStandaloneHelper(env, binary, dataDir, { deps })).toBe(0);
    expect(await exists(autostart)).toBe(false);
    expect(await exists(path.join(dataDir, "bin"))).toBe(false);
    expect(await exists(pairings)).toBe(true);

    expect(await uninstallStandaloneHelper(env, binary, dataDir, { deps, removeSiteData: true })).toBe(0);
    expect(await exists(pairings)).toBe(false);
    expect(await exists(folders)).toBe(false);
  });
});

describe("createBridgeShim", () => {
  it("starts the helper executable next to it with --host=bridge and passes the browser arguments on", () => {
    expect(createBridgeShim("labshelf-helper.exe")).toBe('@echo off\r\n"%~dp0labshelf-helper.exe" --host=bridge %*\r\n');
  });
});
