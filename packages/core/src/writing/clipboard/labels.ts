// Renames the labels of pasted LaTeX or Typst that the document already defines (or that the paste defines twice), and
// points the references inside the paste at the new names, so a paste never makes a duplicate label.

export type PasteFormat = "latex" | "typst";

const LATEX_COMMENT = /(?<!\\)%.*$/gm;
const LATEX_LABEL = /\\label\s*\{([^{}]*)\}/g;
// \ref and its kin, starred or not, with an optional argument before the key list (\cref{a,b} lists several keys).
const LATEX_REF = /\\(?:ref|eqref|cref|Cref|autoref|pageref|nameref|vref|labelcref|cpageref|Cpageref)\*?\s*(?:\[[^\]]*\]\s*)?\{([^{}]*)\}/g;
const TYPST_NAME = String.raw`[\p{L}\p{N}_][\p{L}\p{N}_:.\-]*`;
// A label is `<name>` after anything but `(`; `#ref(<name>)` is a reference.
const TYPST_LABEL = new RegExp(`(?<!\\()<(${TYPST_NAME})>`, "gu");
const TYPST_LABEL_REF = new RegExp(`(?<=\\()<(${TYPST_NAME})>`, "gu");
const TYPST_REF = new RegExp(`(?<![\\p{L}\\p{N}_])@(${TYPST_NAME})`, "gu");
// TRAP: a reference that ends a sentence ("see @fig-a.") does not take the full stop.
const TRAILING_PUNCTUATION = /[.:]+$/;

/** The labels the text defines, in order: LaTeX outside comments, Typst `<name>` outside `#ref(…)`. */
function listLabels(text: string, format: PasteFormat): string[] {
  if (format === "latex") return [...text.replace(LATEX_COMMENT, "").matchAll(LATEX_LABEL)].map((match) => match[1]!.trim());
  return [...text.matchAll(TYPST_LABEL)].map((match) => match[1]!);
}

/** `name-2`, `name-3`, … the first free one; a name that already ends in `-N` counts on from its stem (`eq:a-2` → `eq:a-3`). */
function deriveFreshLabel(name: string, taken: ReadonlySet<string>): string {
  const stem = name.replace(/-\d+$/, "");
  for (let n = 2; ; n += 1) {
    const candidate = `${stem}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * The new name of each pasted label, by occurrence, and the renames the references follow: a label already in the
 * document, or defined earlier in the paste, gets a fresh name; references follow the first renamed definition of a name,
 * and none when the paste's first definition kept its name.
 */
function planRenames(labels: readonly string[], documentLabels: ReadonlySet<string>): { names: string[]; renames: Map<string, string> } {
  const taken = new Set([...documentLabels, ...labels]);
  const seen = new Set<string>();
  const renames = new Map<string, string>();
  const names = labels.map((label) => {
    const clash = documentLabels.has(label) || seen.has(label);
    const firstInPaste = !seen.has(label);
    seen.add(label);
    if (!clash) return label;
    const fresh = deriveFreshLabel(label, taken);
    taken.add(fresh);
    if (firstInPaste) renames.set(label, fresh);
    return fresh;
  });
  return { names, renames };
}

function renameLatex(pasted: string, names: readonly string[], renames: ReadonlyMap<string, string>): string {
  let index = 0;
  // Commented labels were not counted, so they keep their name and do not advance the occurrence index.
  const withLabels = pasted.replace(new RegExp(`${LATEX_COMMENT.source}|${LATEX_LABEL.source}`, "gm"), (whole: string, name?: string) => {
    if (name === undefined) return whole;
    const next = names[index++]!;
    return whole.replace(`{${name}}`, `{${next}}`);
  });
  return withLabels.replace(LATEX_REF, (whole: string, list: string) => {
    const keys = list.split(",").map((key) => key.replace(key.trim(), renames.get(key.trim()) ?? key.trim()));
    return `${whole.slice(0, whole.lastIndexOf("{"))}{${keys.join(",")}}`;
  });
}

function renameTypst(pasted: string, names: readonly string[], renames: ReadonlyMap<string, string>): string {
  let index = 0;
  const follow = (name: string): string => renames.get(name) ?? name;
  return pasted
    .replace(TYPST_LABEL, () => `<${names[index++]!}>`)
    .replace(TYPST_LABEL_REF, (_whole, name: string) => `<${follow(name)}>`)
    .replace(TYPST_REF, (_whole, raw: string) => {
      const name = raw.replace(TRAILING_PUNCTUATION, "");
      return `@${follow(name)}${raw.slice(name.length)}`;
    });
}

/**
 * The pasted text with every label that `documentText` already defines, or that the paste defines twice, renamed to the
 * first free `name-N` (a prefix such as `eq:` stays: `eq:energy` → `eq:energy-2`), and the references inside the paste
 * (`\ref`, `\eqref`, `\cref{a,b}`, … starred too; Typst `@name` and `#ref(<name>)`) following the rename. References in
 * the document are left alone.
 * @param format the pasted text's language; LaTeX when absent
 */
export function renameClashingLabels(pasted: string, documentText: string, format: PasteFormat = "latex"): string {
  const labels = listLabels(pasted, format);
  if (labels.length === 0) return pasted;
  const { names, renames } = planRenames(labels, new Set(listLabels(documentText, format)));
  if (names.every((name, index) => name === labels[index])) return pasted;
  return format === "latex" ? renameLatex(pasted, names, renames) : renameTypst(pasted, names, renames);
}
