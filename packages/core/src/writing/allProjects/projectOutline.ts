// Derives the All projects detail pane's outline: the document's headings in reading order across the include tree, nested, each with its word count.
import { countWords } from "../../latex/index.js";
import { deriveLineOffsets } from "../../text/index.js";
import type { ReadingOrderPiece } from "../checks/index.js";
import { deriveNestedHeadings, findOutlineHeadings, type HeadingNode } from "../outline/index.js";
import type { ProjectFormat } from "../project/index.js";
import type { ProjectOutlineSection } from "./projectModel.js";

interface PlacedHeading {
  title: string;
  level: number;
  file: string;
  line: number;
  /** Offset in the joined reading-order text where the heading's own text ends and its section's body starts. */
  bodyStart: number;
  /** Offset in the joined text where the heading starts. */
  start: number;
}

/** Each heading of each piece, its line moved to the piece's file and its offsets to the joined text. */
function placeHeadings(format: ProjectFormat, pieces: readonly ReadingOrderPiece[]): PlacedHeading[] {
  const placed: PlacedHeading[] = [];
  let base = 0;
  for (const piece of pieces) {
    const starts = deriveLineOffsets(piece.text);
    for (const heading of findOutlineHeadings(format, piece.text)) {
      const start = base + (starts[heading.line] ?? 0);
      const lineEnd = piece.text.indexOf("\n", starts[heading.line] ?? 0);
      placed.push({
        title: heading.title, level: heading.level, file: piece.path, line: piece.line + heading.line,
        start, bodyStart: lineEnd < 0 ? base + piece.text.length : base + lineEnd,
      });
    }
    // The pieces are joined with "\n", the same way the word count joins them.
    base += piece.text.length + 1;
  }
  return placed;
}

function toSection(node: HeadingNode<PlacedHeading & { own: number }>): ProjectOutlineSection {
  const children = node.children.map(toSection);
  const { title, level, file, line, own } = node.entry;
  return { title, level, file, line, words: own + children.reduce((sum, child) => sum + child.words, 0), children };
}

/** Text before the first heading belongs to no section; a section's own words run from its heading's line to the next heading. */
export function deriveProjectOutline(format: ProjectFormat, pieces: readonly ReadingOrderPiece[]): ProjectOutlineSection[] {
  const headings = placeHeadings(format, pieces);
  const text = pieces.map((piece) => piece.text).join("\n");
  const counted = headings.map((heading, index) => ({
    ...heading, own: countWords(text.slice(heading.bodyStart, headings[index + 1]?.start ?? text.length)),
  }));
  return deriveNestedHeadings(counted).map(toSection);
}
