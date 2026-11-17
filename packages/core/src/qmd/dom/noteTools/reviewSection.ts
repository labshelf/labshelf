// The Format tab's Review: what makes the note look untidy, grouped by kind, each group saying why it matters and fixing with one click; Fix all
// tidies the whole note in one go and says how many things it changed (the editor's undo takes each item's fixes back).
import { renderElement } from "../../../ui/dom/index.js";
import { renderIcon, type IconName } from "../../../ui/icons/index.js";
import type { FormatIssue, IssueRule } from "../formatReview.js";
import type { NoteBarEditor } from "../noteBar.js";
import { formatSection, keepFocus, undoKey } from "./formatParts.js";

interface RuleWords { readonly title: string; readonly why: string; readonly icon: IconName; readonly fix: string }

/** Each kind of issue in the order the review lists them: what it is, why it matters, its glyph and what its fix does. */
const RULES: Readonly<Record<IssueRule, RuleWords>> = {
  "heading-skip": { title: "Headings that skip a level", why: "A heading two levels under the one before breaks the structure and the numbering.", icon: "heading", fix: "Set each one a level under the heading before it" },
  "plain-math": { title: "Math typed as text", why: "x^2 or \\alpha written in a sentence shows as plain text; as inline math it renders.", icon: "function-square", fix: "Turn each one into inline math" },
  "equation-label": { title: "Equations without a label", why: "A label numbers the equation and lets you refer to it with @eq-….", icon: "sigma", fix: "Label each one after its section" },
  "cell-label": { title: "Cells without a label", why: "A label names the cell in the outline, in problems and in references.", icon: "code", fix: "Label each one after its language and section" },
  "empty-block": { title: "Empty lines and headings", why: "Leftover empty blocks add gaps that look like mistakes.", icon: "minus", fix: "Remove them" },
};
const ORDER = Object.keys(RULES) as IssueRule[];
const SHOWN_PER_GROUP = 4;

interface Found { readonly editor: NoteBarEditor; readonly issue: FormatIssue }

export interface ReviewView { readonly el: HTMLElement; render(): void }

/** The Review section over `editors`; `expanded` holds the groups opened, kept while the column lives. */
export function reviewSection(editors: () => readonly NoteBarEditor[], expanded: Set<IssueRule>): ReviewView {
  const count = renderElement("span", { class: "qmd-format-count" });
  const fixAll = keepFocus(renderElement("button", { class: "qmd-format-primary", type: "button", title: `Fix everything below; ${undoKey()} in the note undoes it` }, "Fix all"));
  const done = renderElement("p", { class: "qmd-review-done", role: "status", hidden: true });
  const list = renderElement("div", { class: "qmd-review-list" });
  const el = formatSection("Review", [count, fixAll], done, list);
  let shown = "";
  let doneTimer: ReturnType<typeof setTimeout> | undefined;

  const found = (): Found[] => editors().flatMap((editor) => editor.handle.formatIssues().map((issue) => ({ editor, issue })));

  /** Fixes `rows` editor by editor and says how many changed. */
  function fix(rows: readonly Found[]): void {
    let fixed = 0;
    for (const editor of new Set(rows.map((row) => row.editor))) {
      fixed += editor.handle.fixIssues(rows.filter((row) => row.editor === editor).map((row) => row.issue.id));
    }
    if (fixed === 0) return;
    done.textContent = `Tidied ${fixed} ${fixed === 1 ? "thing" : "things"} · ${undoKey()} in the note undoes it`;
    done.hidden = false;
    clearTimeout(doneTimer);
    doneTimer = setTimeout(() => { done.hidden = true; }, 3500);
  }
  fixAll.addEventListener("click", () => fix(found()));

  function issueRow(row: Found): HTMLElement {
    const go = keepFocus(renderElement("button", { class: "qmd-review-issue", type: "button", title: "Show it in the note" },
      renderElement("span", { class: "qmd-review-quote" }, row.issue.text)));
    go.addEventListener("click", () => { row.editor.handle.reveal(row.issue.pos); });
    const one = keepFocus(renderElement("button", { class: "qmd-review-fix", type: "button", title: RULES[row.issue.rule].fix }, "Fix"));
    one.addEventListener("click", () => fix([row]));
    return renderElement("div", { class: "qmd-review-issue-row", role: "listitem" }, go, one);
  }

  function group(rule: IssueRule, rows: readonly Found[]): HTMLElement {
    const words = RULES[rule];
    const open = expanded.has(rule);
    const toggle = keepFocus(renderElement("button", { class: "qmd-review-group-head", type: "button", "aria-expanded": String(open), title: words.why },
      renderElement("span", { class: "qmd-review-chevron", html: renderIcon("chevron-right"), "aria-hidden": "true" }),
      renderElement("span", { class: "qmd-review-icon", html: renderIcon(words.icon), "aria-hidden": "true" }),
      renderElement("span", { class: "qmd-review-title" }, words.title),
      renderElement("span", { class: "qmd-review-n" }, String(rows.length))));
    toggle.addEventListener("click", () => { if (open) expanded.delete(rule); else expanded.add(rule); shown = ""; render(); });
    const fixGroup = keepFocus(renderElement("button", { class: "qmd-review-fix", type: "button", title: words.fix }, "Fix"));
    fixGroup.addEventListener("click", () => fix(rows));
    const body = open ? [renderElement("div", { class: "qmd-review-issues", role: "list" },
      renderElement("p", { class: "qmd-review-why" }, words.why),
      ...rows.slice(0, SHOWN_PER_GROUP).map(issueRow),
      ...(rows.length > SHOWN_PER_GROUP ? [renderElement("p", { class: "qmd-review-more" }, `and ${rows.length - SHOWN_PER_GROUP} more`)] : []))] : [];
    return renderElement("div", { class: `qmd-review-group${open ? " is-open" : ""}`, "data-rule": rule }, renderElement("div", { class: "qmd-review-group-line" }, toggle, fixGroup), ...body);
  }

  function render(): void {
    const rows = found();
    const signature = JSON.stringify([rows.map((row) => [row.editor.itemId, row.issue.id, row.issue.text]), [...expanded]]);
    if (signature === shown) return;
    shown = signature;
    count.textContent = rows.length > 0 ? String(rows.length) : "";
    fixAll.hidden = rows.length === 0;
    if (rows.length === 0) {
      list.replaceChildren(renderElement("div", { class: "qmd-review-clean" },
        renderElement("span", { class: "qmd-review-clean-icon", html: renderIcon("check"), "aria-hidden": "true" }),
        renderElement("span", {}, renderElement("strong", {}, "Looks tidy"), renderElement("span", { class: "qmd-review-clean-sub" }, "Nothing to fix in this note."))));
      return;
    }
    list.replaceChildren(...ORDER.flatMap((rule) => {
      const ofRule = rows.filter((row) => row.issue.rule === rule);
      return ofRule.length > 0 ? [group(rule, ofRule)] : [];
    }));
  }

  return { el, render };
}
