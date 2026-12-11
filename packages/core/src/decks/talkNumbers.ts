// The one numbering of a talk's slides, read by the strip, the Grid, the status bar, the presenter and the preview: Beamer's frame number,
// so every surface says what the audience reads in the footer.

/**
 * One unit of a talk in page order: a frame of the source, or a section divider page the build shipped (a frame of the theme's template).
 * `unnumbered` is a frame with the `noframenumbering` option; `built: false` is a slide the last build did not ship (added since);
 * `restart` is the first frame after `\appendix` when the count starts again there (the `appendixnumberbeamer` package).
 */
export interface TalkUnit { kind: "frame" | "section"; unnumbered?: boolean; built?: boolean; restart?: boolean }

/** Each unit's number (undefined for an unnumbered frame), the total of the part each unit is in, and the total of the talk's first part. */
export interface TalkNumbers { numbers: Array<number | undefined>; totals: number[]; total: number }

/**
 * Numbers the units of a talk as Beamer numbers its frames: every frame and every divider counts one, an unnumbered frame gets no number
 * and does not advance the count, and a restart starts a new part at 1. Slides not built yet continue the count of the last part after its
 * last shipped number, so the shipped ones keep the numbers of the PDF. A part's total is the last number given in it. Without a build
 * (every unit built, none unnumbered) this is 1..N in the order given.
 */
export function numberTalkUnits(units: readonly TalkUnit[]): TalkNumbers {
  const numbers: Array<number | undefined> = units.map(() => undefined);
  const partOf: number[] = [];
  const last: number[] = [0];
  for (const [i, unit] of units.entries()) {
    if (unit.restart && unit.built !== false) last.push(0);
    const part = last.length - 1;
    partOf.push(part);
    if (unit.built === false || unit.unnumbered) continue;
    numbers[i] = ++last[part]!;
  }
  const end = last.length - 1;
  for (const [i, unit] of units.entries()) {
    if (unit.built !== false) continue;
    partOf[i] = end;
    if (!unit.unnumbered) numbers[i] = ++last[end]!;
  }
  return { numbers, totals: partOf.map((part) => last[part]!), total: last[0]! };
}

/** Whether a LaTeX frame's source opens with the `noframenumbering` option, which keeps it out of Beamer's frame count. */
export function hasNoFrameNumbering(frameSource: string): boolean {
  const options = /^\s*\\begin\s*\{frame\}\s*(?:<[^>]*>\s*)?\[([^\]]*)\]/.exec(frameSource)?.[1];
  return options !== undefined && /(^|,)\s*noframenumbering\s*(,|=|$)/.test(options);
}

/**
 * The 1-based line of the `\appendix` after which the frame count starts again: only with the `appendixnumberbeamer` package, since plain
 * Beamer keeps counting through the appendix. Undefined otherwise.
 */
export function appendixRestartLine(text: string): number | undefined {
  const lines = text.split("\n").map((line) => line.replace(/(^|[^\\])%.*$/, "$1"));
  if (!lines.some((line) => /\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\bappendixnumberbeamer\b[^}]*\}/.test(line))) return undefined;
  const at = lines.findIndex((line) => /\\appendix(?![a-zA-Z])/.test(line));
  return at < 0 ? undefined : at + 1;
}

/** "Slide n of N", as every surface words a slide's place; a slide without a number says so with the total. */
export function talkPositionLabel(number: number | undefined, total: number): string {
  return number === undefined ? `Unnumbered slide · ${total} in all` : `Slide ${number} of ${total}`;
}

/**
 * The frame number of each PDF page from the kinds and keys of the page map's units (`unitOfPage` of readTalkPages: pages of one unit share
 * a key, a page of no unit starts with "page:"), 0 for a page with no number, and the total of the part each page is in (0 for a page of no
 * unit). `unnumbered` names the keys of the `noframenumbering` frames, `restart` the key of the frame the count starts again at
 * (appendixRestartLine). `total` is the talk's first part.
 */
export function numberTalkPages(unitOfPage: readonly string[], unnumbered: ReadonlySet<string> = new Set(), restart?: string): { numberOfPage: number[]; totalOfPage: number[]; total: number } {
  const keys: string[] = [];
  for (const key of unitOfPage) if (!key.startsWith("page:") && keys.at(-1) !== key) keys.push(key);
  const units = keys.map((key): TalkUnit => ({ kind: key.startsWith("section:") ? "section" : "frame", unnumbered: unnumbered.has(key), restart: key === restart }));
  const { numbers, totals, total } = numberTalkUnits(units);
  let at = -1;
  let previous: string | undefined;
  const unitAt = unitOfPage.map((key) => {
    if (key.startsWith("page:")) return -1;
    if (key !== previous) { at++; previous = key; }
    return at;
  });
  return { numberOfPage: unitAt.map((i) => (i < 0 ? 0 : numbers[i] ?? 0)), totalOfPage: unitAt.map((i) => (i < 0 ? 0 : totals[i]!)), total };
}

/** A talk's PDF pages as readTalkPages reads them; each part may be absent (no page map, or a host that sends only the slides). */
export interface TalkPageNumbers { slideOfPage?: readonly number[] | null; numberOfPage?: readonly number[]; totalOfPage?: readonly number[] }

/**
 * "Slide n of N · page p of P" for 0-based page `page` of `pageCount`, by the frame number the footer shows; an unnumbered frame says so,
 * and a page with neither a number nor a source slide (or every page without numbers) reads "Page p of P".
 */
export function talkPageLabel(page: number, pageCount: number, pages: TalkPageNumbers | null | undefined): string {
  const plain = `page ${page + 1} of ${pageCount}`;
  const number = pages?.numberOfPage?.[page] ?? 0;
  const total = pages?.totalOfPage?.[page] ?? 0;
  if (number > 0) return `${talkPositionLabel(number, total)} · ${plain}`;
  if (pages?.numberOfPage && (pages.slideOfPage?.[page] ?? -1) >= 0) return `${talkPositionLabel(undefined, total)} · ${plain}`;
  return `Page ${page + 1} of ${pageCount}`;
}
