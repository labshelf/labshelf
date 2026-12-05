// Handles the reader messages on the paper's glossary.json: posts the glossary after ready (building it on the first open of a paper without one), and answers add, edit, hide, regenerate, refine and summarize, posting the glossary again after each write.
import { formatError } from "../errors/index.js";
import { createEntryId } from "../glossary/autoId.js";
import type { Glossary, GlossaryTerm } from "../glossary/entry.js";
import type { WebviewToHost } from "./protocol/index.js";
import { READER_LOG_MODULE, type HostContext, type MessageAnswers } from "./hostPorts.js";

/** The paper glossary a reader host reads and writes; `generate` answers "written" when it wrote new automatic entries. `refine` and `summarize` are absent where the host has no AI glossary. */
export interface ReaderGlossaryPort { read(paperId: string): Promise<import("../glossary/entry.js").GlossaryReadResult>; update(paperId: string, change: (glossary: import("../glossary/entry.js").Glossary) => import("../glossary/entry.js").Glossary): Promise<import("../glossary/entry.js").Glossary>; generate(paperId: string, force: boolean): Promise<string>; refine?(paperId: string): Promise<{ readonly ok: boolean; readonly reason?: string }>; summarize?(term: string): Promise<{ readonly definition: string; readonly by: string }> }

type Busy = "generating" | "refining";

const isAutomatic = (entry: GlossaryTerm): boolean => entry.origin === "auto" || entry.origin === "ai";

function logFailure(ctx: HostContext, err: unknown, command: WebviewToHost["command"]): void {
  void ctx.ports.logger.error(READER_LOG_MODULE, err, { paperId: ctx.ports.paper.id, command });
}

/**
 * Reads the paper's glossary and posts it without the hidden entries; a failed read is logged and posts nothing.
 * @returns the read, or undefined when there is no glossary port or the read failed.
 */
async function postGlossary(ctx: HostContext, command: WebviewToHost["command"], busy?: Busy): Promise<Awaited<ReturnType<ReaderGlossaryPort["read"]>> | undefined> {
  const { glossary, paper, post } = ctx.ports;
  if (!glossary) { return undefined; }
  try {
    const result = await glossary.read(paper.id);
    post({
      type: "glossary",
      terms: result.glossary.terms.filter((t) => !t.hidden),
      ...(result.readOnlyReason !== undefined ? { readOnlyReason: result.readOnlyReason } : {}),
      aiAvailable: glossary.refine !== undefined,
      ...(busy ? { busy } : {}),
    });
    return result;
  } catch (err) {
    logFailure(ctx, err, command);
    return undefined;
  }
}

/** True when the paper has no glossary file yet: nothing written, nothing generated, and nothing that keeps it from being written. */
function hasNoGlossaryFile(result: Awaited<ReturnType<ReaderGlossaryPort["read"]>>): boolean {
  const { glossary } = result;
  return result.readOnlyReason === undefined && glossary.terms.length === 0 && glossary.invalidTerms.length === 0 && glossary.generated === undefined;
}

/** Posts the glossary after a `ready`; on the first one of the reader, a paper without a glossary file is built once and posted again when the build wrote it. */
export async function postGlossaryAfterReady(ctx: HostContext): Promise<void> {
  const { glossary, paper } = ctx.ports;
  if (!glossary) { return; }
  const first = !ctx.state.glossaryChecked;
  ctx.state.glossaryChecked = true;
  const result = await postGlossary(ctx, "ready");
  if (!first || !result || !hasNoGlossaryFile(result)) { return; }
  try {
    if (await glossary.generate(paper.id, false) === "written") { await postGlossary(ctx, "ready"); }
  } catch (err) {
    logFailure(ctx, err, "ready");
  }
}

/** Applies `change` to the glossary file and posts the result; a failed write becomes a notice. Without a glossary port nothing is written. */
async function writeGlossary(ctx: HostContext, command: WebviewToHost["command"], verb: string, change: (glossary: Glossary) => Glossary): Promise<void> {
  const { glossary, paper, notify } = ctx.ports;
  if (!glossary) { return; }
  try {
    await glossary.update(paper.id, change);
  } catch (err) {
    logFailure(ctx, err, command);
    notify(`Failed to ${verb} the glossary entry: ${formatError(err)}`, "error");
  }
  await postGlossary(ctx, command);
}

function withTerms(glossary: Glossary, terms: readonly GlossaryTerm[]): Glossary {
  return { ...glossary, terms };
}

function addedEntry(glossary: Glossary, msg: Extract<WebviewToHost, { command: "glossaryAdd" }>): GlossaryTerm {
  const anchor = { ...(msg.page !== undefined ? { page: msg.page } : {}), ...(msg.quote ? { quote: msg.quote } : {}) };
  return {
    id: createEntryId(new Set(glossary.terms.map((t) => t.id))),
    term: msg.term,
    ...(msg.symbol ? { symbol: msg.symbol } : {}),
    ...(msg.kind ? { kind: msg.kind } : {}),
    definition: msg.definition,
    origin: "user",
    ...(Object.keys(anchor).length > 0 ? { anchor } : {}),
    extra: {},
  };
}

function editedEntry(entry: GlossaryTerm, msg: Extract<WebviewToHost, { command: "glossaryEdit" }>): GlossaryTerm {
  const { symbol: _symbol, ...rest } = entry;
  return {
    ...rest,
    term: msg.term,
    definition: msg.definition,
    ...(msg.symbol ? { symbol: msg.symbol } : {}),
    ...(isAutomatic(entry) ? { edited: true as const } : {}),
  };
}

/** Runs a long glossary job: posts the glossary marked busy, runs it, then posts the glossary as the job left it. */
async function runGlossaryJob(ctx: HostContext, command: WebviewToHost["command"], busy: Busy, job: () => Promise<void>): Promise<void> {
  if (!ctx.ports.glossary) { return; }
  await postGlossary(ctx, command, busy);
  try {
    await job();
  } catch (err) {
    logFailure(ctx, err, command);
    ctx.ports.notify(`The glossary could not be ${busy === "generating" ? "built" : "refined"}: ${formatError(err)}`, "error");
  }
  await postGlossary(ctx, command);
}

export const glossaryHandlers: Pick<MessageAnswers, "glossaryAdd" | "glossaryEdit" | "glossaryHide" | "glossaryRegenerate" | "glossaryRefine" | "glossarySummarize"> = {
  glossaryAdd: (ctx, msg) => writeGlossary(ctx, "glossaryAdd", "add", (g) => withTerms(g, [...g.terms, addedEntry(g, msg)])),

  glossaryEdit: (ctx, msg) => writeGlossary(ctx, "glossaryEdit", "edit", (g) =>
    withTerms(g, g.terms.map((t) => (t.id === msg.termId ? editedEntry(t, msg) : t)))),

  // An automatic entry stays as a hidden stub so the next generation does not bring it back; the user's own entry goes.
  glossaryHide: (ctx, msg) => writeGlossary(ctx, "glossaryHide", "hide", (g) => withTerms(g, g.terms.flatMap((t): GlossaryTerm[] => {
    if (t.id !== msg.termId) { return [t]; }
    return isAutomatic(t) ? [{ ...t, hidden: true }] : [];
  }))),

  glossaryRegenerate: (ctx) => runGlossaryJob(ctx, "glossaryRegenerate", "generating", async () => {
    await ctx.ports.glossary?.generate(ctx.ports.paper.id, true);
  }),

  glossaryRefine: async (ctx) => {
    const port = ctx.ports.glossary;
    if (!port?.refine) { return; }
    await runGlossaryJob(ctx, "glossaryRefine", "refining", async () => {
      const outcome = await port.refine!(ctx.ports.paper.id);
      if (!outcome.ok && outcome.reason) { ctx.ports.notify(outcome.reason, "info"); }
    });
  },

  glossarySummarize: async (ctx, msg) => {
    const port = ctx.ports.glossary;
    if (!port?.summarize) { return; }
    try {
      const { definition, by } = await port.summarize(msg.term);
      ctx.ports.post({ type: "glossarySummary", term: msg.term, definition, by });
    } catch (err) {
      logFailure(ctx, err, "glossarySummarize");
      ctx.ports.notify(`No definition could be written for ${msg.term}: ${formatError(err)}`, "error");
    }
  },
};
