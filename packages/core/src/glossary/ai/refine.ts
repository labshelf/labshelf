// Refines a paper glossary with the glossary AI connection: numbered candidate sentences and the symbol list go out, entries anchored to a real sentence come back.
// INVARIANT: only the picked connection is used, never another; an entry whose sentence id was not sent is dropped.
import { AI_UNUSABLE_TEXT, askAiText, redactAiKey, resolveAiUseWithKeys, type AiFetch, type KeyedAiUse } from "../../ai/aiClient.js";
import { AI_DEFAULT_VISION_MODELS, type AiSettings } from "../../ai/aiSettings.js";
import type { AiCredentialStore } from "../../ai/credentials.js";
import { autoEntryId } from "../autoId.js";
import { GLOSSARY_KINDS, type Glossary, type GlossaryKind, type GlossaryTerm } from "../entry.js";

export interface GlossaryAiDeps {
  /** The app's AI settings, read before each request so a change applies at once. */
  settings(): Promise<AiSettings>;
  readonly credentials: AiCredentialStore;
  readonly fetch: AiFetch;
}

/** The most sentences one refine request sends. */
const MAX_SENTENCES = 200;
const REFINE_MAX_TOKENS = 4000;
const AI_CONFIDENCE = 0.7;

/** Abbreviations whose period does not end a sentence. */
const NON_TERMINAL = /(?:^|[\s(])(?:e\.g|i\.e|et al|fig|eq)\.$/i;
const BOUNDARY = /[.?!]\s+(?=\p{Lu})/gu;
const DEFINITION_CUE = /\bdefined\b|\bdenot|\blet\b|\bwhere\b|\bcall|\brefer|\bi\.e\.|\bstands for\b|\babbreviat|\bnotation\b/i;

/** Splits one page's text into sentences, whitespace collapsed. */
function splitSentences(text: string): string[] {
  const flat = text.replace(/\s+/g, " ").trim();
  const out: string[] = [];
  let start = 0;
  for (const match of flat.matchAll(BOUNDARY)) {
    const end = match.index + 1;
    if (NON_TERMINAL.test(flat.slice(start, end))) { continue; }
    const sentence = flat.slice(start, end).trim();
    if (sentence !== "") { out.push(sentence); }
    start = match.index + match[0].length;
  }
  const rest = flat.slice(start).trim();
  if (rest !== "") { out.push(rest); }
  return out;
}

/** Every sentence of the pages with an id `p<page>s<n>`, `n` counting from 1 on each page. */
export function numberSentences(pages: readonly { readonly page: number; readonly text: string }[]): readonly { readonly id: string; readonly page: number; readonly text: string }[] {
  return pages.flatMap(({ page, text }) => splitSentences(text).map((sentence, index) => ({ id: `p${page}s${index + 1}`, page, text: sentence })));
}

/** The prompt of a refine request: the numbered sentences, the known symbols and the JSON reply shape. */
export function buildRefinePrompt(sentences: readonly { readonly id: string; readonly text: string }[], symbols: readonly string[]): string {
  return [
    "You build the glossary of a scientific paper: its terms, its symbols and its abbreviations, each with a short definition.",
    "Use only the numbered sentences below, taken from the paper. Every definition is at most 25 words and taken from the paper, never invented.",
    "Each entry names the id of the one sentence it comes from in \"sentence\"; leave out anything no sentence defines.",
    "\"kind\" is \"term\", \"symbol\" or \"abbreviation\"; \"symbol\" is the LaTeX of the symbol, only for symbols.",
    "Reply with JSON only, no prose: {\"entries\":[{\"term\":\"...\",\"symbol\":\"...\",\"kind\":\"term\",\"definition\":\"...\",\"sentence\":\"p1s1\"}]}",
    "",
    `Symbols found in the paper: ${symbols.length > 0 ? symbols.join(", ") : "(none)"}`,
    "",
    "Sentences:",
    ...sentences.map((sentence) => `[${sentence.id}] ${sentence.text}`),
  ].join("\n");
}

/** The reply's text without surrounding code fences. */
function stripFences(text: string): string {
  let current = text.trim();
  for (let fence = /^```[\w-]*[ \t]*\n?([\s\S]*?)\n?[ \t]*```$/.exec(current); fence; fence = /^```[\w-]*[ \t]*\n?([\s\S]*?)\n?[ \t]*```$/.exec(current)) {
    current = fence[1]!.trim();
  }
  return current;
}

const nonEmpty = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined);

/**
 * Reads a refine reply into ai entries anchored to the sentence each names.
 * @returns the kept entries; [] for a malformed reply. Entries with an unknown sentence id or an empty term or definition are dropped.
 */
export function parseRefineReply(reply: string, paperId: string, sentences: readonly { readonly id: string; readonly page: number; readonly text: string }[]): GlossaryTerm[] {
  let parsed: unknown;
  try { parsed = JSON.parse(stripFences(reply)); } catch { return []; }
  const entries = typeof parsed === "object" && parsed !== null ? (parsed as { entries?: unknown }).entries : undefined;
  if (!Array.isArray(entries)) { return []; }
  const byId = new Map(sentences.map((sentence) => [sentence.id, sentence]));
  const seen = new Set<string>();
  const out: GlossaryTerm[] = [];
  for (const raw of entries) {
    if (typeof raw !== "object" || raw === null) { continue; }
    const fields = raw as Record<string, unknown>;
    const term = nonEmpty(fields["term"]);
    const definition = nonEmpty(fields["definition"]);
    const sentence = typeof fields["sentence"] === "string" ? byId.get(fields["sentence"].trim()) : undefined;
    if (term === undefined || definition === undefined || sentence === undefined) { continue; }
    const symbol = nonEmpty(fields["symbol"]);
    const kind: GlossaryKind = (GLOSSARY_KINDS as readonly unknown[]).includes(fields["kind"]) ? (fields["kind"] as GlossaryKind) : "term";
    const id = autoEntryId(paperId, kind, symbol ?? term, sentence.page).replace(/^auto-/, "ai-");
    if (seen.has(id)) { continue; }
    seen.add(id);
    out.push({
      id,
      term,
      ...(symbol !== undefined ? { symbol } : {}),
      kind,
      definition,
      origin: "ai",
      confidence: AI_CONFIDENCE,
      anchor: { page: sentence.page, quote: sentence.text },
      extra: {},
    });
  }
  return out;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The sentences worth sending: a definition cue or a term of the glossary, at most `MAX_SENTENCES`. */
function candidateSentences(
  sentences: readonly { readonly id: string; readonly page: number; readonly text: string }[],
  glossary: Glossary,
): readonly { readonly id: string; readonly page: number; readonly text: string }[] {
  const names = [...new Set(glossary.terms.flatMap((entry) => [entry.term, ...(entry.aliases ?? [])]).map((name) => name.trim()).filter((name) => /\p{L}/u.test(name)))];
  const termPattern = names.length > 0 ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map(escapeRegExp).join("|")})(?![\\p{L}\\p{N}])`, "iu") : undefined;
  return sentences.filter((sentence) => DEFINITION_CUE.test(sentence.text) || (termPattern?.test(sentence.text) ?? false)).slice(0, MAX_SENTENCES);
}

/** The glossary connection, model and key, or the words for why it cannot be used. Never another connection. */
export async function resolveGlossaryUse(deps: GlossaryAiDeps, connectionId: string | undefined): Promise<KeyedAiUse | string> {
  const settings = await deps.settings();
  const chosen = connectionId ?? settings.glossary.connectionId;
  const pick = { ...(chosen !== undefined ? { connectionId: chosen } : {}), ...(settings.glossary.model !== undefined ? { model: settings.glossary.model } : {}) };
  const use = await resolveAiUseWithKeys(settings, pick, deps.credentials, AI_DEFAULT_VISION_MODELS);
  return typeof use === "string" ? AI_UNUSABLE_TEXT[use] : use;
}

/**
 * Asks the glossary connection for entries of a paper and merges them into its glossary.
 * Not gated by the glossary mode: callers decide when to call.
 * @returns the glossary with previous non-edited ai entries replaced, everything else kept; or why it could not (key redacted)
 */
export async function refineGlossary(
  deps: GlossaryAiDeps,
  input: { readonly paperId: string; readonly pages: readonly { readonly page: number; readonly text: string }[]; readonly glossary: Glossary; readonly connectionId?: string; readonly signal?: AbortSignal },
): Promise<{ readonly ok: true; readonly glossary: Glossary } | { readonly ok: false; readonly reason: string }> {
  const use = await resolveGlossaryUse(deps, input.connectionId);
  if (typeof use === "string") { return { ok: false, reason: use }; }
  const sentences = candidateSentences(numberSentences(input.pages), input.glossary);
  const symbols = [...new Set(input.glossary.terms.flatMap((entry) => (entry.symbol !== undefined && entry.symbol.trim() !== "" ? [entry.symbol.trim()] : [])))];
  let reply: string;
  try {
    reply = await askAiText(use.connection, use.key, use.model, { prompt: buildRefinePrompt(sentences, symbols), maxTokens: REFINE_MAX_TOKENS }, deps.fetch, input.signal);
  } catch (error) {
    return { ok: false, reason: redactAiKey(error instanceof Error ? error.message : String(error), use.key) };
  }
  const kept = input.glossary.terms.filter((entry) => entry.origin !== "ai" || entry.edited === true);
  const keptIds = new Set(kept.map((entry) => entry.id));
  const added = parseRefineReply(reply, input.paperId, sentences).filter((entry) => !keptIds.has(entry.id));
  return {
    ok: true,
    glossary: {
      ...input.glossary,
      terms: [...kept, ...added],
      generated: {
        ...input.glossary.generated,
        heuristics: input.glossary.generated?.heuristics ?? 0,
        ai: { provider: use.connection.provider, model: use.model, at: new Date().toISOString() },
      },
    },
  };
}
