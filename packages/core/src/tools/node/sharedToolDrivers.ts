// Builds every tool driver over the shared providers of this computer's tools folder, as VS Code and LabShelf Helper both do: TeX, Pandoc, Chromium
// and LabShelf's R made here, Python and pix2tex passed in because each host already holds them.
import { createSharedChromiumProvider } from "../../decks/node/managedChromium.js";
import type { Pix2texProvider } from "../../equations/node/installPix2tex.js";
import { createSharedTexProvider } from "../../latex/node/index.js";
import type { ILogger } from "../../ports/index.js";
import type { PythonProvider } from "../../qmd/compute/node/managedPython.js";
import { createManagedRProvider } from "../../qmd/compute/node/managedR.js";
import { createSharedPandocProvider } from "../../writing/project/node/managedPandoc.js";
import { createToolDrivers, type ToolDriver } from "./toolDrivers.js";

export interface SharedToolDriversOptions {
  toolsDir: string;
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  homeDir: string;
  logger: ILogger;
  python: PythonProvider;
  pix2tex: Pix2texProvider;
}

export function createSharedToolDrivers(options: SharedToolDriversOptions): ToolDriver[] {
  const { toolsDir, env, platform, homeDir, logger } = options;
  const shared = { env, platform, homeDir, logger, fetchImpl: fetch };
  return createToolDrivers({
    toolsDir, env, platform, homeDir, logger,
    providers: {
      tex: createSharedTexProvider(shared), python: options.python, pandoc: createSharedPandocProvider(shared),
      chromium: createSharedChromiumProvider(shared), pix2tex: options.pix2tex,
      r: createManagedRProvider({ toolsDir, platform, homeDir, arch: process.arch, logger, fetchImpl: fetch }),
    },
  });
}
