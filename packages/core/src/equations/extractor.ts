/** Builds the equation port from an ordered list of sources: the first one with LaTeX wins, and when none has any the reader gets the offers. */
import type { ILogger } from "../ports/index.js";
import type { EquationPort, EquationRequest } from "../reader/hostPorts.js";

const MODULE = "equations/extractor";

export interface EquationSource { id: 'arxiv' | 'pix2tex' | 'ai'; available(request: EquationRequest): Promise<boolean>; read(request: EquationRequest, onProgress: (m: string, f?: number) => void, signal?: AbortSignal): Promise<{ latex: string; provider?: string; number?: string; label?: string } | undefined> }

/** The source with its method switch: unavailable while `isOn` reads false, so the extractor skips it. */
export function gateEquationSource(source: EquationSource, isOn: () => Promise<boolean>): EquationSource {
  return { ...source, available: async (request) => (await isOn()) && source.available(request) };
}

export interface EquationOffers { pix2tex(): Promise<'install' | 'installHelper' | 'none'>; aiKey(): boolean }

// The sentence a display sits in ends on it: a "," "." ";" or ":" (maybe behind spacing such as \, or ~) is the prose's, not
// the equation's. An escaped \; or \, and the "." of \right. are LaTeX, and stay.
const TRAILING_PUNCTUATION = /(?:\s|\\[,;:!> ]|\\q?quad\b|~)*(?<!\\)(?<!\\right)[.,;:](?:\s|~)*$/;
const CLOSING_ENVIRONMENT = /(\s*\\end\s*\{[^}]*\}\s*)$/;

/**
 * The LaTeX of a display as a note holds it alone: the indentation all its lines share removed, leading tabs as two
 * spaces each, and the sentence punctuation after it dropped, also from inside closing environments (`aligned`, `split`).
 * @returns the tidied LaTeX, trimmed
 */
export function tidyEquationLatex(latex: string): string {
  const lines = latex.replace(/\r\n?/g, "\n").split("\n");
  const indents = lines.filter((line) => line.trim()).map((line) => /^[ \t]*/.exec(line)![0]);
  let shared = indents[0] ?? "";
  for (const indent of indents) { while (!indent.startsWith(shared)) { shared = shared.slice(0, -1); } }
  const dedented = lines.map((line) => line.slice(Math.min(shared.length, line.length - line.trimStart().length)).replace(/^\t+/, (tabs) => "  ".repeat(tabs.length)));
  return dropTrailingPunctuation(dedented.join("\n").trim());
}

function dropTrailingPunctuation(latex: string): string {
  const closing = CLOSING_ENVIRONMENT.exec(latex);
  if (closing && closing.index > 0) { return `${dropTrailingPunctuation(latex.slice(0, closing.index))}${closing[1]!.trimEnd()}`; }
  return latex.replace(TRAILING_PUNCTUATION, "");
}

export function createEquationExtractor(deps: { sources: EquationSource[]; offers: EquationOffers; logger: ILogger; installPix2tex?: EquationPort['installPix2tex']; addAiKey?: EquationPort['addAiKey'] }): EquationPort {
  const { sources, offers, logger } = deps;
  const port: EquationPort = {
    async extract(request, onProgress, signal) {
      if (signal?.aborted) { return { kind: "failed", reason: "cancelled" }; }
      for (const source of sources) {
        try {
          if (!(await source.available(request))) { continue; }
          const found = await source.read(request, onProgress, signal);
          if (signal?.aborted) { return { kind: "failed", reason: "cancelled" }; }
          if (found !== undefined) {
            return {
              kind: "latex",
              latex: tidyEquationLatex(found.latex),
              source: source.id,
              ...(found.provider !== undefined ? { provider: found.provider } : {}),
              ...(found.number !== undefined ? { number: found.number } : {}),
              ...(found.label !== undefined ? { label: found.label } : {}),
            };
          }
        } catch (error) {
          if (signal?.aborted) { return { kind: "failed", reason: "cancelled" }; }
          void logger.error(MODULE, error, { source: source.id, paperId: request.paperId });
        }
      }
      return { kind: "unavailable", offers: { pix2tex: await offers.pix2tex(), aiKey: offers.aiKey() } };
    },
    ...(deps.installPix2tex ? { installPix2tex: deps.installPix2tex } : {}),
    ...(deps.addAiKey ? { addAiKey: deps.addAiKey } : {}),
  };
  return port;
}
