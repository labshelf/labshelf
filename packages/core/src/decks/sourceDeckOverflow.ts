// Which slides of a talk overflow: LaTeX frames holding an Overfull \vbox line, Typst slides that spill onto extra pages (D10); and
// which blocks of a compiled poster run off its page.
import type { SourceDeckNode } from "./sourceDeckBlocks.js";
import { sameSourcePath } from "./sourceDeckFiles.js";
import type { SourceDeckRect } from "./sourceDeckPositions.js";
import type { SourceDeckPath } from "./sourceDeckSelect.js";

/** Where a build reported content taller than the page: the project-relative '/' path of the source file and the 1-based line. */
export interface DeckOverflowMark { file: string; line: number }

/** The tree indexes of the slides whose lines (in their own file, the main file when a node names none) hold a mark. */
export function overfullSlides(tree: readonly SourceDeckNode[], marks: readonly DeckOverflowMark[], mainPath: string): Set<number> {
  const marked = new Set<number>();
  tree.forEach((node, index) => {
    if (node.kind !== "slide") return;
    const file = node.file ?? mainPath;
    if (marks.some((mark) => node.line <= mark.line && mark.line <= node.endLine && sameSourcePath(mark.file, file, "/"))) marked.add(index);
  });
  return marked;
}

// How far past a page's edge a box may reach, in pt, before it counts as off the page: the positions TeX saves are rounded.
const PAGE_EDGE_TOLERANCE = 1;

/** Whether a box, in PDF points from the page's top-left corner, reaches past an edge of a page of `size` (also in points). */
export function leavesPage(box: { left: number; top: number; right: number; bottom: number }, size: { width: number; height: number }): boolean {
  return box.left < -PAGE_EDGE_TOLERANCE || box.top < -PAGE_EDGE_TOLERANCE
    || box.right > size.width + PAGE_EDGE_TOLERANCE || box.bottom > size.height + PAGE_EDGE_TOLERANCE;
}

// PLATFORM: tikzposter never warns about a column that runs off the page (its nodes just leave it), and beamerposter's Overfull \vbox
// names the frame's last line, inside no block. Both still record where the block really ends, so the box shows the overflow.
/**
 * The `c.b` keys (column and child index, as `overflowingPosterBlocks` gives them) of the poster blocks whose box in the build's page map
 * leaves its page. `boxOf` gives a block's box by its [column, block] path and `sizeOf` the size of a 1-based page in points; a block
 * without a box, or on a page of unknown size, is not judged.
 */
export function offPagePosterBlocks(
  tree: readonly SourceDeckNode[], boxOf: (path: SourceDeckPath) => SourceDeckRect | undefined,
  sizeOf: (page: number) => { width: number; height: number } | undefined,
): string[] {
  const keys: string[] = [];
  tree.forEach((column, c) => {
    if (column.kind !== "column") return;
    (column.children ?? []).forEach((child, b) => {
      const box = child.kind === "block" ? boxOf([c, b]) : undefined;
      const size = box && sizeOf(box.page);
      if (box && size && leavesPage(box, size)) keys.push(`${c}.${b}`);
    });
  });
  return keys;
}

// A Typst slide with overlays makes several pages on purpose.
const OVERLAY = /#(?:pause|uncover|only|meanwhile|alternatives|one-by-one)(?![\w-])|(?<![\w#-])pause(?![\w-])/;

const collapse = (text: string): string => text.replace(/\s+/g, " ").trim().toLowerCase();

/** The tree indexes of the Typst slides that take more than one page without overlays, found by walking the page texts for the slide
 * titles; empty when the pages do not outnumber the slides or a titled slide cannot be found (unknown). */
export function spilledTypstSlides(tree: readonly SourceDeckNode[], textOf: (file: string | undefined) => string, pageTexts: readonly string[]): Set<number> {
  const slides = tree.flatMap((node, index) => (node.kind === "slide" ? [index] : []));
  if (pageTexts.length <= slides.length) return new Set();
  const pages = pageTexts.map(collapse);
  const firsts: number[] = [];
  let previous = -1;
  for (const index of slides) {
    const title = tree[index]!.title === undefined ? "" : collapse(tree[index]!.title!);
    let first = previous + 1;
    if (title) {
      while (first < pages.length && !pages[first]!.includes(title)) first += 1;
      if (first >= pages.length) return new Set();
    }
    firsts.push(first);
    previous = first;
  }
  const spilled = new Set<number>();
  const sources = new Map<string | undefined, string>();
  slides.forEach((index, at) => {
    const next = firsts[at + 1] ?? pageTexts.length;
    if (next - firsts[at]! <= 1) return;
    const node = tree[index]!;
    if (!sources.has(node.file)) sources.set(node.file, textOf(node.file));
    if (!OVERLAY.test(sources.get(node.file)!.slice(node.range[0], node.range[1]))) spilled.add(index);
  });
  return spilled;
}
