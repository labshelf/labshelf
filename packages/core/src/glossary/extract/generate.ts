// Generates the automatic entries of a paper glossary from its PDF text and source facts, and merges them in without losing the user's work.
import { SOURCE_FACTS_VERSION } from "../../paperSource/load.js";
import type { SourceGlossaryFacts } from "../../paperSource/glossaryFacts.js";
import { autoEntryId } from "../autoId.js";
import { normalizeTerm, type GlossaryTerm } from "../entry.js";
import type { GlossaryStore } from "../paperGlossaryStore.js";
import type { GlossaryCandidate } from "./candidate.js";
import { extractFromPages } from "./pdfHeuristics.js";
import { sourceCandidates } from "./sourceHeuristics.js";

/** Bumped when the heuristics' output changes, so every paper is generated again. */
export const GLOSSARY_HEURISTICS_VERSION = 1;

type Pages = readonly { readonly page: number; readonly text: string }[];

function toAutoEntry(paperId: string, candidate: GlossaryCandidate): GlossaryTerm {
  return {
    id: autoEntryId(paperId, candidate.kind, candidate.symbol ?? candidate.term, candidate.page),
    term: candidate.term,
    ...(candidate.symbol !== undefined ? { symbol: candidate.symbol } : {}),
    kind: candidate.kind,
    definition: candidate.definition,
    ...(candidate.aliases !== undefined && candidate.aliases.length > 0 ? { aliases: [...candidate.aliases] } : {}),
    origin: "auto",
    confidence: candidate.confidence,
    anchor: { ...(candidate.page !== undefined ? { page: candidate.page } : {}), quote: candidate.quote },
    extra: {},
  };
}

/** A plain auto entry is replaced on every run; edited auto entries and hidden stubs are the user's and stay. */
const isPlainAuto = (term: GlossaryTerm): boolean => term.origin === "auto" && term.edited !== true && term.hidden !== true;

/**
 * Replaces the plain auto entries of `glossary` with entries for `candidates`, in candidate order. User, ai and edited auto
 * entries, hidden stubs and invalid terms stay in place; a candidate whose id is a kept entry's (an edited or hidden auto entry) is dropped.
 */
export function mergeGenerated(glossary: import("../entry.js").Glossary, paperId: string, candidates: readonly import("./candidate.js").GlossaryCandidate[], contentHash: string): import("../entry.js").Glossary {
  const kept = glossary.terms.filter((term) => !isPlainAuto(term));
  const taken = new Set(kept.map((term) => term.id));
  const added: GlossaryTerm[] = [];
  for (const candidate of candidates) {
    const entry = toAutoEntry(paperId, candidate);
    if (taken.has(entry.id)) { continue; }
    taken.add(entry.id);
    added.push(entry);
  }
  const ai = glossary.generated?.ai;
  return { ...glossary, terms: [...kept, ...added], generated: { heuristics: GLOSSARY_HEURISTICS_VERSION, contentHash, ...(ai !== undefined ? { ai } : {}) } };
}

const candidateKey = (candidate: GlossaryCandidate): string => `${candidate.kind}\u0000${normalizeTerm(candidate.symbol ?? candidate.term)}`;

/** One candidate for a concept found in both: the source's symbol and definition, the PDF's page and quote when the source has no page. */
function combine(source: GlossaryCandidate, pdf: GlossaryCandidate): GlossaryCandidate {
  const aliases = [...new Set([...(source.aliases ?? []), ...(pdf.aliases ?? [])])];
  const located = source.page === undefined && pdf.page !== undefined;
  return {
    kind: source.kind,
    term: source.term,
    ...(source.symbol !== undefined ? { symbol: source.symbol } : pdf.symbol !== undefined ? { symbol: pdf.symbol } : {}),
    definition: source.definition || pdf.definition,
    ...(aliases.length > 0 ? { aliases } : {}),
    ...(located ? { page: pdf.page } : source.page !== undefined ? { page: source.page } : {}),
    quote: located ? pdf.quote : source.quote,
    confidence: Math.max(source.confidence, pdf.confidence),
  };
}

/** The PDF candidates in order, each merged with the first source candidate of the same kind and key; source candidates without a PDF match follow in fact order. */
function combineCandidates(fromSource: readonly GlossaryCandidate[], fromPdf: readonly GlossaryCandidate[]): GlossaryCandidate[] {
  const sourceByKey = new Map<string, GlossaryCandidate>();
  for (const candidate of fromSource) {
    const key = candidateKey(candidate);
    if (!sourceByKey.has(key)) { sourceByKey.set(key, candidate); }
  }
  const used = new Set<GlossaryCandidate>();
  const out = fromPdf.map((candidate) => {
    const source = sourceByKey.get(candidateKey(candidate));
    if (source === undefined || used.has(source)) { return candidate; }
    used.add(source);
    return combine(source, candidate);
  });
  return [...out, ...fromSource.filter((candidate) => !used.has(candidate))];
}

interface GlossaryGeneratorDeps {
  readonly store: GlossaryStore<string>;
  pdfText(paperId: string): Promise<{ readonly hash: string; readonly pages: Pages } | null>;
  sourceFacts?(paperId: string): Promise<SourceGlossaryFacts | null>;
}

type GenerateResult = "written" | "unchanged" | "skipped" | "failed";

async function runGenerate(deps: GlossaryGeneratorDeps, paperId: string, force: boolean): Promise<GenerateResult> {
  const text = await deps.pdfText(paperId);
  if (text === null) { return "skipped"; }
  const contentHash = `${text.hash}:${SOURCE_FACTS_VERSION}:${GLOSSARY_HEURISTICS_VERSION}`;
  const current = await deps.store.read(paperId);
  if (current.readOnlyReason !== undefined) { return "skipped"; }
  if (!force && current.glossary.generated?.contentHash === contentHash) { return "unchanged"; }
  const facts = deps.sourceFacts ? await deps.sourceFacts(paperId) : null;
  const candidates = combineCandidates(facts ? sourceCandidates(facts, text.pages) : [], extractFromPages(text.pages));
  await deps.store.update(paperId, (glossary) => mergeGenerated(glossary, paperId, candidates, contentHash));
  return "written";
}

/**
 * Builds the paper glossary generator. Jobs run one at a time; a paper whose content hash (PDF hash, source facts version,
 * heuristics version) is already stored is left alone unless forced. generate never rejects.
 */
export function createGlossaryGenerator(deps: { readonly store: import("../paperGlossaryStore.js").GlossaryStore<string>; pdfText(paperId: string): Promise<{ readonly hash: string; readonly pages: readonly { readonly page: number; readonly text: string }[] } | null>; sourceFacts?(paperId: string): Promise<import("../../paperSource/glossaryFacts.js").SourceGlossaryFacts | null> }): { generate(paperId: string, options?: { readonly force?: boolean }): Promise<"written" | "unchanged" | "skipped" | "failed"> } {
  // INVARIANT: a job never rejects, so one failure cannot stall the jobs behind it.
  let tail: Promise<unknown> = Promise.resolve();
  return {
    generate(paperId, options) {
      const job = tail.then(async (): Promise<GenerateResult> => {
        try {
          return await runGenerate(deps, paperId, options?.force === true);
        } catch (error) {
          console.warn(`Glossary generation failed for ${paperId}: ${error instanceof Error ? error.message : String(error)}`);
          return "failed";
        }
      });
      tail = job;
      return job;
    },
  };
}
