# Glossary — design decisions (from the planning conversation with the user)

Written by the orchestrator. Every spec of this plan follows these decisions; a spec that needs to deviate is a planning bug.

## Goal

Every paper, writing project and Space has a glossary, and the three talk to each other. A paper's glossary is generated automatically (local heuristics) when the paper is added; the user edits it and adds terms. A project's and a Space's glossary come pre-filled (semi-filled) from the glossaries of their papers. Terms show as hovers in the reader (and in the LaTeX source editor for a project), and a project generates a LaTeX symbol table. An AI API (the user's own Anthropic/OpenAI key, already supported by the app) optionally refines a paper's glossary.

Apps: VS Code and browser. Terminal: out of scope (non-goal).

## Three roles

- **Paper glossary**: the vocabulary of that paper's authors (what σ means *in this paper*, where it is defined: page and quote). Auto-generated, used by the reader hover and the reader's Glossary tab (a "priming glossary", in order of first appearance).
- **Project glossary**: the manuscript's own notation. Source of the LaTeX symbol table and of hovers in the source editor.
- **Space glossary**: the vocabulary of the topic (already exists as `spaces/<id>/glossary.json`). Shows that paper A's θ and paper B's w are the same concept.

## Entries

One entry shape for all three files, extending the existing Space `GlossaryTerm` (`packages/core/src/spaces/space.ts:202-222`) additively — `SPACE_FORMAT_VERSION` stays 1, unknown keys keep round-tripping through `extra`:

- `id` (string), `term` (string, always present, may be the symbol's name), `definition` (string, always present, may be empty), `symbol?` (LaTeX, e.g. `\eta`, `\mathbf{x}`)
- `kind?`: `term` | `symbol` | `abbreviation` (default `term`)
- `aliases?`: string[] (e.g. the expansion and the short form of an abbreviation)
- `origin?`: `auto` | `ai` | `user` (missing = `user`, so existing Space terms read as user terms)
- `confidence?`: number 0..1 (auto and ai only)
- `anchor?`: `{ page?: number, quote?: string }` — where the term is defined in the paper (paper glossary only)
- `source?`: existing `{ paperId, page? }`, extended with `termId?` — a **reference** to a paper glossary entry (adopted entries in project/Space)
- `overridden?`: array of `term` | `symbol` | `definition` — fields of an adopted entry the user changed locally
- `hidden?`: true — an auto entry the user deleted (paper) or an inherited suggestion the user dismissed (project/Space); kept so regeneration does not bring it back
- `edited?`: true — an auto/ai entry the user edited in a paper glossary; regeneration never touches it

Position-sensitive definitions (ScholarPhi): a paper glossary may hold several entries with the same term/symbol and different `anchor.page`; the hover shows the one with the greatest anchor page ≤ the page being read (else the first).

Ids of auto entries are deterministic (hash of paper id + kind + normalized term/symbol + anchor page), so two members of a share never duplicate them. User entries use the existing random `createEntryId`.

## Files

- Paper: `glossary.json` in the paper's folder in the library, beside `notes.qmd` (same top-level shape as the Space file: `{version: 1, terms: [...]}` plus `generated?: { heuristics: <n>, ai?: { provider, model, at } }`). Missing file = empty glossary; unreadable = empty read-only (same rules as the Space file). Synced/mirrored/conflict-copied like the paper's other sidecar files (keep mine / keep the other).
- Project: `.labshelf/glossary.json` in the project, same shape, shared with the project like other `.labshelf/*.json` that are shared.
- Space: existing `spaces/<id>/glossary.json`, same shape.
- Contracts to write/extend: `documents/contracts/spaces.md` (term fields), `library-format.md` (paper glossary file, project `.labshelf/glossary.json`, conflict copies), `remote-library.md` (mirror list), `collaboration.md` (glossary table: which fields are shared; `hidden` stays shared per entry — simplest, documented).

## Inheritance ("semi-filled")

A pure core function composes a view; nothing inherited is copied into the file until the user acts:

- Project inherits from every paper in the project's `labshelf.bib` (cited first).
- Space inherits from its papers (`space.papers`) and from the own (non-hidden) entries of its linked projects (`space.projects`).
- View = own entries (adopted ones resolved against the live paper entry: each field comes from the paper unless listed in `overridden` or the paper entry is unavailable, then the stored copy is used) + **suggestions**: inherited entries that are not hidden, not adopted, grouped by concept key (normalized term, else symbol), ranked by number of papers, each group listing its papers and symbols ("learning rate — η in 12 papers, α in 3").
- Actions: **adopt** (writes an own entry with `source: {paperId, termId}` and a snapshot of term/symbol/definition so collaborators without that paper still see it), **hide** (writes a `hidden` stub keyed to the suggestion's concept key), **override** (edit an adopted entry: adds the field to `overridden`), **add own term**.
- Grouping is lexical only (normalized text, aliases, abbreviation expansions). No local models.

## Automatic extraction (local heuristics, no models)

Runtime-neutral core, input = per-page PDF text (`extractPageTexts`) and, when available, the arXiv LaTeX source the app already fetches (`packages/core/src/paperSource`, `packages/core/src/equations`). Each candidate has a page, a quote and a confidence.

- Abbreviations: Schwartz–Hearst ("Mixture of Experts (MoE)").
- Definition patterns (English, plus Portuguese where cheap): "X is defined as", "we call/denote/refer to … as X", "let X be/denote", "where X is/denotes", "X, i.e. …".
- Notation / Nomenclature / List of symbols sections: line-wise "symbol — description".
- From TeX source when present: `where $x$ is/denotes …`, `let $x$ be …`, `\nomenclature{}{}`, `\newglossaryentry`, `\newacronym`, `\DeclareMathOperator`, defining formulae (`$sym = …$`, symbol on the left of `=` / `:=`).
- Regeneration merges: replaces non-edited auto entries, keeps `edited`, `user`, `ai` entries and `hidden` stubs.
- Runs when a paper is added and when its PDF arrives; also "Regenerate" on demand.

## AI refinement (optional, user's API key)

- AI is organised by **connections** (`packages/core/src/ai/aiSettings.ts`: `{id, provider: anthropic|openai|gemini|custom, name, baseUrl?}`, keys by connection id) and **functions** (readImages, similar), each with its own connection/model pick resolved by `resolveAiUseWithKeys` (`packages/core/src/ai/aiClient.ts`), which respects `localOnly` and never falls back to another connection. Add `askAiText` beside `askAiVision` in `aiClient.ts` (same `send`, auth headers, redaction) and a `listKeyedConnections` helper; add a third function **glossary** to `AiSettings` (`glossary: { mode: 'off'|'demand'|'auto', connectionId?, model? }`, default mode `demand`), with its card in the Settings AI category beside Read images (same picker pattern, `aiFunctionCards.ts`). See `ai-settings.brief.yaml`.
- The popup lists **keyed connections by their name** (not providers). It is hooked to user add paths only (VS Code `importPapers` in `command/importProgress.ts` and `addPaperByIdentifier` in `command/importCommands.ts`; browser: the capture popup's save reply / library page), never to `events.paperAdded`, which also fires for synced papers. Automatic mode runs from the same hooks. One prompt per import batch.
- Glossary prompt: numbered candidate sentences + symbol list (not the whole PDF) → JSON entries, each with the id of a sentence of the paper; entries without a valid sentence id are dropped (traceable). Origin `ai`. Cheap model.
- Term summary: for a user-added term, the local index (`AiService.searchByText`) finds the best sentences of the library; without a key they are offered as the definition (extractive); with a key, the AI writes a short summary citing those sentences.
- Show what is sent before the first request of a kind; never switch provider silently; a failure is visible.
- Settings (real, not mock), category AI, group Glossary: **Glossary with AI**: Off | On demand (default) | Automatic; **Glossary provider**: Ask | Anthropic | OpenAI (Automatic uses this; Ask = first with a key).
- **Popup on paper add** (VS Code and browser): when the mode is On demand and at least one key is saved, after a paper is added a non-modal prompt asks whether to generate its glossary with AI; if more than one key is saved it also asks which provider. Buttons: Use AI / Not now / Don't ask again (sets mode Off). Importing many papers at once asks once for the batch.

## Surfaces

- Reader (VS Code and browser): dotted underline only on words/symbols that have a definition (scent), hover/click tooltip with the position-sensitive definition, its page link ("Defined here" when in the defining sentence), Edit; a Glossary tab in the reader sidebar (list in order of first appearance, edit, add, hide, Regenerate, Refine with AI); selection popup "Add to glossary" with a prefilled definition. Symbols: standalone tokens in the text layer (Greek letters, single italic letters only when the glossary has them); single Latin letters are hoverable but not underlined.
- Project: a Glossary panel in the source editor (own entries + suggestions, adopt/hide/edit/add); hover over terms and symbol macros in the LabShelf source editor; **Insert symbol table**: a linked block between marker comments, built from own entries whose symbol occurs in the project's sources, ordered by first appearance, written as `tabular` or `\nomenclature` / `glossaries` when the project loads those packages; marked out of date when the glossary changes, updated on request, never overwritten when hand-edited (same pattern as code listings).
- Space: the existing Glossary tab gains suggestions (from papers and linked projects), adopt/hide, origin badges, source paper links.

## Non-goals

Terminal app UI; local ML models; whole-PDF upload to AI; symbol bounding boxes by recompiling TeX (ScholarPhi's approach); automatic merging of concepts.

## Decisions taken after the scouts (see research/*.brief.yaml)

- Paper file: `glossary.json` in the paper's own folder (moves with the paper, like `notes.qmd`), under a distinct constant (e.g. `PAPER_GLOSSARY_FILE`; `GLOSSARY_FILE` stays the Space file). Conflict copies: keep mine / keep the other, as for the Space file. Auto ids are deterministic so re-extraction on two devices writes the same entries.
- Shared model: move the glossary types/parser/serializer out of `spaces/space.ts` into a new `packages/core/src/glossary/` module that the Space code re-uses (Space keeps its exported names working).
- Project file `.labshelf/glossary.json` is added to `SHARED_TOOL_FILES` (`collab/sharedFiles.ts`) so coauthors share the notation.
- Remote library mirror of paper/project glossaries: out of scope for this plan (documented as not mirrored).
- Extraction triggers: (1) VS Code, after the import's text-layer job settles (`command/importProgress.ts` `addTextLayersOfAdded`); (2) every host, lazily on the reader's first `ready` when the paper has no glossary file (covers the browser, which has no add hook with a DOM). Content hash of the PDF (+ source facts version) recorded in `generated` to skip unchanged papers.
- Source facts: extend `paperSource` parsing with glossary facts (macros via `latex/source.ts` `scanLatexSource`, `\nomenclature`, `\newacronym`, `\newglossaryentry`, "where $x$ is" sentences, defining formulae) and bump `SOURCE_FACTS_VERSION`.
- Math rendering in tooltips: MathJax `renderMathSvg` (`latex/hover/renderMathSvg.ts`); no KaTeX.
- Reader: new sidebar tab `glossary` (add to `SIDEBAR_TABS`, older apps fall back), hover branch in `hoverPreview.ts` gated by `prefs.hoverPreviews`, citation hover wins on overlap; "Add to glossary" in `selectionBubble.ts`; host messages like `sourceFacts`/notes (`reader/protocol/messages.ts`, `messageGuards.ts`, `hostMessages.ts`).
- Project: the symbol table is a new link kind on `writing/dom/sourceEditor/linkMarks.ts` (copy `noteLinks.ts`), LaTeX only (Typst: no table, action hidden); package detection generalised from `deriveListingStyle`; hover via `citationHover.ts` pattern in the LabShelf editor, plus a `registerHoverProvider` in the VS Code text editor; the project's paper ids extracted from `updateProjectBibliography` into an exported function.
