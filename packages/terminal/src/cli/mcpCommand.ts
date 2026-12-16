// Serves the library's sources, and a writing project's decks when there is one, to an MCP client over stdio (`labshelf mcp`).
import type { ILogger } from "@labshelf/core";
import { createDeckTools } from "@labshelf/core/decks/node";
import { createMcpServer, type McpTool } from "@labshelf/core/mcp";
import { runStdioServer } from "@labshelf/core/mcp/node";
import { NodePdfOpener, SOURCE_TOOLS_INSTRUCTIONS, createPdfjsLoader, createSourceTools } from "@labshelf/core/node";

import { LibraryRoot, createLibraryStore, isLibraryRoot } from "../library/index.js";
import { findProject } from "./build/index.js";
import { UsageError } from "./usage.js";

export interface McpCommandOptions { libraryRoot: string; project?: string; cwd: string; input: NodeJS.ReadableStream; output: NodeJS.WritableStream; logger: ILogger; version: string }

const LOG_MODULE = "terminal.mcp";

interface ToolSet { tools: McpTool[]; instructions: string }

const NO_TOOLS: ToolSet = { tools: [], instructions: "" };

/** The tools over the library; it is scanned again for every call, so what other apps add shows up. Nothing in it can write. */
async function openSourceTools({ libraryRoot, logger }: McpCommandOptions): Promise<ToolSet> {
  if (!await isLibraryRoot(libraryRoot)) {
    await logger.log("WARN", LOG_MODULE, "No library found, so its sources are not served", { libraryRoot });
    return NO_TOOLS;
  }
  const paths = new LibraryRoot(libraryRoot);
  const store = createLibraryStore(paths, logger);
  const records = async () => {
    await store.reload();
    return [...store.snapshot.papers.values()].map((entry) => entry.record);
  };
  const tools = createSourceTools({ env: { libraryRoot: paths.root }, records, pdf: new NodePdfOpener(createPdfjsLoader()), logger });
  return { tools, instructions: SOURCE_TOOLS_INSTRUCTIONS };
}

/** The deck tools over the project named, or the one around the working directory, which may be absent when the library is served. */
async function openDeckTools({ libraryRoot, project, cwd, logger }: McpCommandOptions, optional: boolean): Promise<ToolSet> {
  try {
    return { tools: createDeckTools(await findProject(libraryRoot, logger, project, cwd), { logger }), instructions: "Call deck_rules before writing a deck." };
  } catch (error) {
    if (!optional || project !== undefined || !(error instanceof UsageError)) { throw error; }
    await logger.log("INFO", LOG_MODULE, "Serving the library without a writing project", { message: error.message });
    return NO_TOOLS;
  }
}

/** @returns the exit code: 0 when the input ended, 2 when the project named is not found or there is neither a project nor a library, 1 for any other failure; the output stays empty on failure */
export async function runMcp(options: McpCommandOptions): Promise<number> {
  const { logger } = options;
  try {
    const sources = await openSourceTools(options);
    const decks = await openDeckTools(options, sources.tools.length > 0);
    const server = createMcpServer({
      name: "labshelf",
      version: options.version,
      tools: [...decks.tools, ...sources.tools],
      instructions: [decks.instructions, sources.instructions].filter(Boolean).join(" "),
      logger,
    });
    await runStdioServer(server, options.input, options.output, logger);
    return 0;
  } catch (error) {
    await logger.error(LOG_MODULE, error);
    return error instanceof UsageError ? 2 : 1;
  }
}
