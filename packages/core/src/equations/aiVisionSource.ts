/** The AI vision sources: send an equation's or a table's PNG with one fixed prompt to the connection and model the Read images settings pick, and return only LaTeX or only a pipe table. */
import { askAiVision, resolveAiUseWithKeys, type AiAsk, type AiFetch, type KeyedAiUse } from "../ai/aiClient.js";
import { AI_DEFAULT_VISION_MODELS, type AiSettings } from "../ai/aiSettings.js";
import type { AiCredentialStore } from "../ai/credentials.js";
import type { ILogger } from "../ports/index.js";
import type { EquationSource } from "./extractor.js";

const MODULE = "equations/aiVisionSource";

/** The fetch the vision sources post through; kept under its old name for hosts. */
export type PostFetch = AiFetch;

/** The default vision model per provider; an alias of `AI_DEFAULT_VISION_MODELS`. */
export const AI_VISION_MODELS = AI_DEFAULT_VISION_MODELS;

const MAX_TOKENS = 1024;
const TABLE_MAX_TOKENS = 4096;

export const AI_VISION_PROMPT =
  "The image shows one mathematical equation from a scientific paper. Return only the LaTeX of the equation in the image: " +
  "no $ or \\[ \\] delimiters, no code fences, no equation number, no prose.";

export const AI_VISION_TABLE_PROMPT =
  "The image shows one table from a scientific paper. Return only a Markdown pipe table of the table in the image: " +
  "the header row first, then a separator row of dashes, then one line per row; no caption, no prose, no code fences. " +
  "Keep math as inline $…$ LaTeX.";

/** Strips code fences around a table reply; null when nothing is left. */
export function cleanTableReply(text: string): string | null {
  let current = text.trim();
  for (let fence = /^```[\w-]*[ \t]*\n?([\s\S]*?)\n?[ \t]*```$/.exec(current); fence; fence = /^```[\w-]*[ \t]*\n?([\s\S]*?)\n?[ \t]*```$/.exec(current)) {
    current = fence[1]!.trim();
  }
  return current === "" ? null : current;
}

export function cleanLatexReply(text: string): string {
  let current = text.trim();
  for (;;) {
    const next = stripOnce(current);
    if (next === current) { return current; }
    current = next;
  }
}

function stripOnce(text: string): string {
  const fence = /^```[\w-]*[ \t]*\n?([\s\S]*?)\n?[ \t]*```$/.exec(text);
  if (fence) { return fence[1]!.trim(); }
  const display = /^\$\$([\s\S]*)\$\$$/.exec(text);
  if (display) { return display[1]!.trim(); }
  const inline = /^\$([\s\S]*)\$$/.exec(text);
  if (inline && text.length >= 2) { return inline[1]!.trim(); }
  const bracket = /^\\\[([\s\S]*)\\\]$/.exec(text);
  if (bracket) { return bracket[1]!.trim(); }
  return text;
}

export const EQUATION_ASK: AiAsk = { prompt: AI_VISION_PROMPT, maxTokens: MAX_TOKENS };
export const TABLE_ASK: AiAsk = { prompt: AI_VISION_TABLE_PROMPT, maxTokens: TABLE_MAX_TOKENS };

export interface AiVisionDeps {
  /** The app's AI settings, read before each request so a change applies at once. */
  settings: () => Promise<AiSettings>;
  credentials: AiCredentialStore;
  fetch: AiFetch;
  logger: ILogger;
  timeoutMs?: number;
}

/** The Read images AI method's connection, model and key; undefined when the method is off or cannot be used. Never another connection. */
async function resolveVision(deps: AiVisionDeps): Promise<KeyedAiUse | undefined> {
  const settings = await deps.settings();
  if (!settings.readImages.ai) { return undefined; }
  const use = await resolveAiUseWithKeys(settings, settings.readImages, deps.credentials, AI_DEFAULT_VISION_MODELS);
  return typeof use === "string" ? undefined : use;
}

/**
 * Reads a table from its PNG with the Read images AI method.
 * @returns a pipe table as the model wrote it, fences stripped, or null when the method is off or unusable or the reply is empty; a failed request throws.
 */
export function createAiVisionTableReader(deps: AiVisionDeps): (png: Uint8Array, signal?: AbortSignal) => Promise<string | null> {
  return async (png, signal) => {
    const use = await resolveVision(deps);
    if (use === undefined) { return null; }
    void deps.logger.log("INFO", MODULE, "AI vision table request", { provider: use.connection.provider, model: use.model, bytes: png.length });
    const reply = await askAiVision(use.connection, use.key, use.model, png, TABLE_ASK, deps.fetch, signal, deps.timeoutMs);
    return cleanTableReply(reply);
  };
}

/** The AI equation source: available while the Read images AI method is on and usable; the result's `provider` is the connection's name. */
export function createAiVisionSource(deps: AiVisionDeps): EquationSource {
  return {
    id: "ai",
    async available() {
      return (await resolveVision(deps)) !== undefined;
    },
    async read(request, onProgress, signal) {
      const use = await resolveVision(deps);
      if (use === undefined) { return undefined; }
      onProgress(`Asking ${use.connection.name} (${use.model})`);
      void deps.logger.log("INFO", MODULE, "AI vision request", { provider: use.connection.provider, model: use.model, paperId: request.paperId, bytes: request.png.length });
      const reply = await askAiVision(use.connection, use.key, use.model, request.png, EQUATION_ASK, deps.fetch, signal, deps.timeoutMs);
      const latex = cleanLatexReply(reply);
      return latex === "" ? undefined : { latex, provider: use.connection.name };
    },
  };
}
