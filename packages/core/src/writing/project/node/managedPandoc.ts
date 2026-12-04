// Keeps the managed pandoc under the shared tools folder: its pin (one release, its archive, SHA-256, executable and download size per platform), its install, and finding pandoc under the user's choice of copy.
import {
  createPinnedToolProvider, findExecutable, findPinEntry, readToolPreference, resolveSharedToolsDir, type PinnedToolEntry, type PinnedToolProvider,
} from "../../../latex/node/index.js";
import { pickToolSource } from "../../../tools/toolsModel.js";
import type { FetchLike, ILogger } from "../../../ports/index.js";

export interface PandocPinEntry extends PinnedToolEntry {
  kind: "zip" | "tar.gz";
  /** The archive's size in bytes, shown before the user accepts the install. */
  bytes: number;
}

export interface PandocPin { version: string; platforms: Partial<Record<string, PandocPinEntry>> }

const VERSION = "3.14";
const RELEASE_URL = `https://github.com/jgm/pandoc/releases/download/${VERSION}/`;

function entry(asset: string, sha256: string, bytes: number, executable: string): PandocPinEntry {
  return { url: RELEASE_URL + asset, sha256, kind: asset.endsWith(".zip") ? "zip" : "tar.gz", executable, bytes };
}

const WINDOWS = entry(`pandoc-${VERSION}-windows-x86_64.zip`, "0144b96e8c7b023fd382ec5ef5bdc475e873f1019d6fa72502492df2c9a94a3b", 43_614_099, `pandoc-${VERSION}/pandoc.exe`);

// Taken 2026-12-03 from pandoc's GitHub release 3.14; each sha256 was computed from the downloaded archive and matches GitHub's asset digest.
// Windows on ARM runs the x86_64 build under emulation; pandoc ships no ARM build for it.
const PIN: PandocPin = {
  version: VERSION,
  platforms: {
    "darwin-arm64": entry(`pandoc-${VERSION}-arm64-macOS.zip`, "58d6593884fec9d4424b641b92503c316d9c36decb2891ff8d73ae74dd3b6304", 43_712_865, `pandoc-${VERSION}-arm64/bin/pandoc`),
    "darwin-x64": entry(`pandoc-${VERSION}-x86_64-macOS.zip`, "891708579061e7b1c1a6ce0df30ebb3cb2b6d0ca045ed3c8554ab830c1e0c270", 27_490_795, `pandoc-${VERSION}-x86_64/bin/pandoc`),
    "linux-x64": entry(`pandoc-${VERSION}-linux-amd64.tar.gz`, "c5f4720cdefb3f7bdc5d07202ef579feef0d1370773c873804dd8fdaa8c4f1b8", 36_635_549, `pandoc-${VERSION}/bin/pandoc`),
    "linux-arm64": entry(`pandoc-${VERSION}-linux-arm64.tar.gz`, "c692f3d78a415741bbbac4cdbbbe26fa7edca1f43d2301b982fbf4009cc8cf7f", 39_208_196, `pandoc-${VERSION}/bin/pandoc`),
    "win32-x64": WINDOWS,
    "win32-arm64": WINDOWS,
  },
};

/** A fresh deep copy of the pin, so callers may change it freely. */
export function pandocPin(): PandocPin {
  const platforms: PandocPin["platforms"] = {};
  for (const [key, value] of Object.entries(PIN.platforms)) {
    if (value) { platforms[key] = { ...value }; }
  }
  return { version: PIN.version, platforms };
}

/** What installing pandoc here would download. */
export interface PandocOffer { version: string; bytes: number }

export interface PandocProvider extends PinnedToolProvider {
  /** The pandoc to run under the user's choice (Automatic: one on PATH, then the managed one); undefined when none fits. */
  resolve(): Promise<string | undefined>;
  /** Undefined where the pin has no build, so there is nothing to install. */
  offer(): PandocOffer | undefined;
}

export interface ManagedPandocOptions { toolsDir: string; platform: NodeJS.Platform; arch: string; logger: ILogger; fetchImpl: FetchLike; env: NodeJS.ProcessEnv; pin?: PandocPin }

// CONTRACT: documents/contracts/managed-tools.md#pandoc
export function createManagedPandocProvider(options: ManagedPandocOptions): PandocProvider {
  const pin = options.pin ?? pandocPin();
  const key = `${options.platform}-${options.arch}`;
  const found = findPinEntry(pin.platforms, key);
  const tool = createPinnedToolProvider({
    name: "pandoc", folder: "pandoc", pinFile: "pandoc-pin.json", module: "ManagedPandoc", version: pin.version, key, entry: found,
  }, options);
  return {
    ...tool,
    async resolve() {
      const preference = await readToolPreference(options.toolsDir, "pandoc");
      const managed = preference === "system" ? undefined : (await tool.status()).executable;
      const system = preference === "labshelf" ? undefined : await findExecutable("pandoc", options.env);
      const source = pickToolSource(preference, system !== undefined, managed !== undefined);
      return source === "system" ? system : source === "labshelf" ? managed : undefined;
    },
    offer() {
      return found ? { version: pin.version, bytes: found.bytes } : undefined;
    },
  };
}

export function createSharedPandocProvider(options: { env: NodeJS.ProcessEnv; platform: NodeJS.Platform; homeDir: string; logger: ILogger; fetchImpl: FetchLike }): PandocProvider {
  const { env, platform, homeDir, logger, fetchImpl } = options;
  return createManagedPandocProvider({ toolsDir: resolveSharedToolsDir(env, platform, homeDir), platform, arch: process.arch, logger, fetchImpl, env });
}
