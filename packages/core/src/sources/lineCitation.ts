/** The citation of lines of a source's text file, as it is pasted into a manuscript. */
// CONTRACT: documents/contracts/sources-mcp.md#sources_cite
import { escapeLatexText } from "../latex/index.js";
import { formatLineRange, type LineRange } from "./anchors/index.js";

export interface LineCitation { pandoc: string; latex: string }

export function createLineCitation(citeKey: string, path: string, range: LineRange): LineCitation {
  const lines = formatLineRange(range);
  // A bracket or brace of the path would end the locator.
  const plain = path.replace(/[[\]{}]/g, encodeURIComponent);
  return { pandoc: `[@${citeKey}, {${plain}, ${lines}}]`, latex: `\\cite[{${escapeLatexText(path)}, ${lines.replace("-", "--")}}]{${citeKey}}` };
}
