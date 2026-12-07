// Registers and unregisters the standalone helper binary for the user: the login item that runs --serve and the labshelf:// handler,
// and removes the retired native-messaging manifests and bridge name an older install left behind.
import { BRIDGE_HOST_SPEC, HELPER_HOST_SPEC, uninstallNativeHost, type NativeHostEnv } from "@labshelf/core/nativeHost/node";

import { createBridgeAliasPath, removeBridgeAlias } from "./bridgeAlias.js";
import { removeLoginItem, systemRegistrationDeps, writeLoginItem, type RegistrationDeps } from "./loginItem.js";
import { removeUrlHandler, writeUrlHandler } from "./urlScheme.js";

const LOG_MODULE = "helper-registration";

/** Runs each step, logs the ones that failed and returns how many did. */
async function runSteps(env: NativeHostEnv, steps: [string, () => Promise<unknown>][]): Promise<number> {
  let failed = 0;
  for (const [name, step] of steps) {
    try {
      await step();
    } catch (error) {
      failed += 1;
      await env.logger.log("ERROR", LOG_MODULE, `${name} failed`, { error: error instanceof Error ? error.message : String(error) });
    }
  }
  return failed;
}

/** Removes this binary's browser manifests of both retired hosts; manifests of another install stay. Returns the warnings' count. */
async function removeNativeMessagingHosts(env: NativeHostEnv, binaryPath: string): Promise<number> {
  const helper = await uninstallNativeHost(env, HELPER_HOST_SPEC, { kind: "binary", path: binaryPath });
  const bridge = await uninstallNativeHost(env, BRIDGE_HOST_SPEC, { kind: "binary", path: createBridgeAliasPath(binaryPath, env.platform) });
  await removeBridgeAlias(binaryPath, env.platform);
  return helper.warnings.length + bridge.warnings.length;
}

/** `--register`. Returns the exit code: 1 when the login item or the URL handler could not be written. */
export async function registerStandaloneHosts(env: NativeHostEnv, binaryPath: string, deps: RegistrationDeps = systemRegistrationDeps(env)): Promise<number> {
  const failed = await runSteps(env, [
    // A manifest that could not be removed is logged by the uninstaller and does not fail registration.
    ["Removing the native-messaging manifests", () => removeNativeMessagingHosts(env, binaryPath)],
    ["Writing the login item", () => writeLoginItem(env, binaryPath, deps)],
    ["Registering the labshelf:// handler", () => writeUrlHandler(env, binaryPath, deps)],
  ]);
  return failed > 0 ? 1 : 0;
}

/** `--unregister`. Returns the exit code: 1 when something this binary registered could not be removed. */
export async function uninstallStandaloneHosts(env: NativeHostEnv, binaryPath: string, deps: RegistrationDeps = systemRegistrationDeps(env)): Promise<number> {
  let warnings = 0;
  const failed = await runSteps(env, [
    ["Removing the login item", () => removeLoginItem(env, binaryPath, deps)],
    ["Removing the labshelf:// handler", () => removeUrlHandler(env, binaryPath, deps)],
    ["Removing the native-messaging manifests", async () => { warnings = await removeNativeMessagingHosts(env, binaryPath); }],
  ]);
  return failed + warnings > 0 ? 1 : 0;
}
