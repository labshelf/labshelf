// Removes the standalone helper from the user's machine: its login item, labshelf:// handler, any old native-messaging manifests,
// the helper's bin/ folder and, on request, the site pairings and the site folder registry.
import { promises as fs } from "node:fs";
import * as path from "node:path";

import type { NativeHostEnv } from "@labshelf/core/nativeHost/node";

import type { RegistrationDeps } from "./loginItem.js";
import { uninstallStandaloneHosts } from "./standaloneHosts.js";

/** The site pairings and the site folder registry in the data folder (helper.md#transport). */
const SITE_DATA_FILES = ["site-pairings.json", "site-folders.json"];

export interface UninstallOptions {
  /** Also forget every paired browser and every folder the site added. */
  removeSiteData?: boolean;
  deps?: RegistrationDeps;
}

/**
 * Returns the unregister exit code. The data folder's projects and logs and the shared managed tools folder stay: they are the user's.
 * PLATFORM: the running binary can be deleted on POSIX; Windows installs live outside bin/ and are removed by the installer.
 */
export async function uninstallStandaloneHelper(env: NativeHostEnv, binaryPath: string, dataDir: string, options: UninstallOptions = {}): Promise<number> {
  const code = await uninstallStandaloneHosts(env, binaryPath, options.deps);
  await fs.rm(path.join(dataDir, "bin"), { recursive: true, force: true });
  if (options.removeSiteData) {
    await Promise.all(SITE_DATA_FILES.map((file) => fs.rm(path.join(dataDir, file), { force: true })));
  }
  return code;
}
