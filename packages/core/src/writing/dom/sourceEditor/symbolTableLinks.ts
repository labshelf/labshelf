// Marks the symbol table a LaTeX manuscript took from the project's glossary with its state, and runs "Insert symbol table", Update and "Show differences" on the source editor.
// CONTRACT: documents/contracts/library-format.md#symbol-tables
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { ILogger, OriginState } from "../../../index.js";
import type { LatexPackage } from "../../../latex/index.js";
import { showToast } from "../../../ui/dom/index.js";
import { scanSymbolTables, symbolTableState } from "../../glossaryLinks/index.js";
import { applyLinkUpdate, createLinkController, ensurePackages, insertBlock, openDiffDialog, type LinkActions, type LinkButton, type LinkController, type LinkMark, type LinkRuntime as SharedRuntime } from "./linkMarks.js";

const MODULE = "editor.symbolTableLinks";

/** The symbol table the project's glossary builds now; null when the project has no glossary. */
export interface SymbolTableSource {
  build(): Promise<{ text: string; style: "tabular" | "nomencl" | "glossaries" } | null>;
}

export interface SymbolTableLinkDeps {
  /** LaTeX only: Typst gets no symbol table. */
  language: "latex";
  source: SymbolTableSource;
  logger: ILogger;
}

/** Insert symbol table at the cursor, and Update and Show differences on the table under it. */
export type SymbolTableActions = LinkActions;

type LinkRuntime = SharedRuntime<SymbolTableLinkDeps>;
type Built = NonNullable<Awaited<ReturnType<SymbolTableSource["build"]>>>;
type Block = ReturnType<typeof scanSymbolTables>[number];
interface ResolvedTable { block: Block; line: number; state: Exclude<OriginState, "fresh"> | "fresh"; built: Built | null }

/** The packages a style needs with their setup lines; a tabular needs none. */
const PACKAGES: Readonly<Record<Built["style"], readonly LatexPackage[]>> = {
  tabular: [],
  nomencl: [{ name: "nomencl", setup: ["\\makenomenclature"] }],
  glossaries: [{ name: "glossaries", setup: ["\\makeglossaries"], providedBy: ["glossaries-extra"] }],
};

function describeState(state: ResolvedTable["state"]): string {
  switch (state) {
    case "fresh": return "Symbol table: the same as the glossary.";
    case "stale": return "Symbol table: the glossary changed since it was inserted. Update replaces this table.";
    case "diverged": return "Symbol table: edited here, so it differs from the glossary. LabShelf will not overwrite it.";
    case "both": return "Symbol table: edited here and changed in the glossary. LabShelf will not overwrite it.";
    case "missing": return "Symbol table: this project has no glossary to compare it with.";
  }
}

/** Every table of `text` with its state; the glossary is built only when the text has a table. */
async function resolveTables({ source }: SymbolTableLinkDeps, text: string, doc: Text): Promise<ResolvedTable[]> {
  const blocks = scanSymbolTables(text);
  if (blocks.length === 0) return [];
  const built = await source.build();
  return blocks.map((block) => ({
    block, line: doc.lineAt(block.from).number - 1, built,
    state: built ? symbolTableState(block, built.text) : "missing",
  }));
}

/** The opening comment of each table that is not fresh. */
function toMarks(doc: Text, resolved: readonly ResolvedTable[]): LinkMark[] {
  return resolved.flatMap(({ block, state }): LinkMark[] =>
    state === "fresh" ? [] : [{ from: block.from, to: doc.lineAt(block.from).to, state, sentence: describeState(state) }]);
}

/** The table whose opening comment is on `line`, or undefined (after a new refresh) when the text changed while the glossary was read. */
async function resolveLine(rt: LinkRuntime, view: EditorView, line: number): Promise<ResolvedTable | undefined> {
  const doc = view.state.doc;
  const found = (await resolveTables(rt.deps, doc.toString(), doc)).find((entry) => entry.line === line);
  if (found && view.state.doc === doc) return found;
  void rt.refresh(view);
  return undefined;
}

const insertTable = (rt: LinkRuntime, view: EditorView): Promise<void> => rt.guarded("insert the symbol table", async () => {
  if (scanSymbolTables(view.state.doc.toString()).length > 0) {
    showToast("This file already has a symbol table. Place the cursor on it to update it.", "info");
    return;
  }
  const built = await rt.deps.source.build();
  if (!built) { showToast("This project has no glossary yet.", "info"); return; }
  insertBlock(view, built.text, rt.deps.language);
  ensurePackages(view, PACKAGES[built.style], "symbol table");
  await rt.refresh(view);
});

async function applyUpdate(rt: LinkRuntime, view: EditorView, line: number): Promise<void> {
  const doc = view.state.doc;
  const found = await resolveLine(rt, view, line);
  if (!found) return;
  if (found.state !== "stale" || !found.built) { showToast(describeState(found.state), "info"); return; }
  const { block, built } = found;
  await applyLinkUpdate(view, doc, rt.refresh, () => view.dispatch({ changes: { from: block.from, to: block.to, insert: built.text.replace(/\n/g, view.state.lineBreak) }, userEvent: "input" }));
}

async function showDiff(rt: LinkRuntime, view: EditorView, line: number): Promise<void> {
  const found = await resolveLine(rt, view, line);
  if (!found) return;
  const { block, built, state } = found;
  if (!built || state === "fresh") { showToast(describeState(state), "info"); return; }
  const glossaryBody = scanSymbolTables(built.text)[0]?.body ?? built.text;
  openDiffDialog({
    view, title: "Symbol table: manuscript ↔ glossary", subtitle: describeState(state),
    columns: [{ heading: "In the manuscript", text: block.body }, { heading: "From the glossary", text: glossaryBody }], updateLabel: "Update",
    update: state === "stale" ? () => void rt.guarded("update the symbol table", () => applyUpdate(rt, view, line)) : undefined,
  });
}

const atCursor = (rt: LinkRuntime, view: EditorView, act: (line: number) => Promise<void>): Promise<void> => rt.guarded("read the symbol table", async () => {
  const head = view.state.selection.main.head;
  const block = scanSymbolTables(view.state.doc.toString()).find((candidate) => candidate.from <= head && head <= candidate.to);
  if (!block) { showToast("Place the cursor on a symbol table inserted from the glossary.", "info"); return; }
  await act(view.state.doc.lineAt(block.from).number - 1);
});

/** The hover's actions for a mark: Update for a stale table, Show differences for any table the glossary can be compared with. */
const buttonsFor = (rt: LinkRuntime) => (view: EditorView, mark: LinkMark, line: number): LinkButton[] => [
  ...(mark.state === "stale" ? [{ label: "Update", primary: true, run: () => applyUpdate(rt, view, line) }] : []),
  ...(mark.state !== "missing" ? [{ label: "Show differences", primary: false, run: () => showDiff(rt, view, line) }] : []),
];

export function createSymbolTableLinks(deps: SymbolTableLinkDeps): LinkController {
  return createLinkController(deps, {
    module: MODULE, subject: "read the symbol table", refreshAction: "refreshSymbolTables",
    compute: async (_rt, text, doc) => toMarks(doc, await resolveTables(deps, text, doc)),
    buttonsFor, insert: insertTable, atCursor, update: applyUpdate, showDiff,
  });
}
