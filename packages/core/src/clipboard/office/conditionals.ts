/** Resolves the conditional comments of Word HTML before tokenizing: equations, list markers and field codes become marker elements, fallbacks are dropped. */

import { decodeEntities } from "./markup.js";

/** Word HTML with its conditionals resolved, and the OMML and field instructions the marker elements point at by `data-i`. */
export interface PreparedOfficeHtml { html: string; equations: string[]; fields: string[] }

// Hidden `<!--[if c]>…<![endif]-->`, revealed `<!--[if c]-->…<!--[endif]-->` and downlevel-revealed `<![if c]>…<![endif]>`.
const CONDITIONAL = /<!--\[if ([^\]]*)\]>([\s\S]*?)<!\[endif\](?:--)?>|<!--\[if ([^\]]*)\]-->([\s\S]*?)<!--\[endif\]-->|<!\[if ([^\]]*)\]>([\s\S]*?)<!\[endif\](?:--)?>/gi;
const FIELD_CHARACTER = /<span[^>]*mso-element:\s*field-(begin|separator|end)[^>]*>(?:\s*<\/span>)?/gi;
const DROPPED_FALLBACKS = /^!\s*support(?:footnotes|annotations|linebreaknewline|emptyparas)/;

// The field characters of a supportFields block as markers; a field begin carries its instruction text (`ADDIN ZOTERO_ITEM CSL_CITATION {…}`).
function fieldMarkers(body: string, fields: string[]): string {
  const marks = [...body.matchAll(FIELD_CHARACTER)];
  let out = "";
  marks.forEach((mark, index) => {
    const kind = mark[1]!.toLowerCase();
    if (kind === "end") { out += "<x-field-end></x-field-end>"; return; }
    if (kind !== "begin") { return; }
    const until = marks[index + 1]?.index ?? body.length;
    const instruction = decodeEntities(body.slice(mark.index + mark[0].length, until).replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
    fields.push(instruction);
    out += `<x-field-begin data-i="${fields.length - 1}"></x-field-begin>`;
  });
  return out;
}

/** @returns `html` without the Windows clipboard header and with every conditional comment resolved. */
export function prepareOfficeHtml(html: string): PreparedOfficeHtml {
  const equations: string[] = [];
  const fields: string[] = [];
  const start = /^Version:\d/.test(html) ? html.indexOf("<") : 0;
  const resolved = html.slice(Math.max(start, 0)).replace(CONDITIONAL, (_whole, hiddenIf?: string, hiddenBody?: string, revealedIf?: string, revealedBody?: string, downlevelIf?: string, downlevelBody?: string) => {
    const condition = (hiddenIf ?? revealedIf ?? downlevelIf ?? "").toLowerCase().replace(/\s+/g, " ").trim();
    const body = hiddenBody ?? revealedBody ?? downlevelBody ?? "";
    if (/^!\s*msequation/.test(condition) || DROPPED_FALLBACKS.test(condition)) { return ""; }
    if (/msequation/.test(condition)) { equations.push(body); return `<x-omml data-i="${equations.length - 1}"></x-omml>`; }
    if (/^!\s*supportlists/.test(condition)) { return `<x-listmarker>${body}</x-listmarker>`; }
    if (/supportfields/.test(condition)) { return fieldMarkers(body, fields); }
    return hiddenIf !== undefined && !condition.startsWith("!") ? "" : body;
  });
  return { html: resolved, equations, fields };
}
