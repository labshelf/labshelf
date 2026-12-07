# Changelog

## 0.0.8

- **Get Started walkthrough**: seven short steps from choosing your library to citing an exact passage, consulting beside your draft and working results out in notes, each with a one-click action.
- A new name and description in the Marketplace and Extensions view: **LabShelf: LaTeX & Typst with Your Papers**.
- After you have built a project on a few different days, LabShelf asks once for a review.

## 0.0.7

- A new Marketplace page that opens with a tour of the whole extension: the library, a note that solves an equation from a paper with Mathematica and plots it with Python, citing a highlight, consulting code, a generated TikZ figure and the outline.
- A clearer name and description in the Extensions view and Marketplace search, and Questions now lead to GitHub Discussions.

## 0.0.6

- **Paper glossaries**: every paper gets a glossary of its terms, symbols and abbreviations, built on your computer from the PDF text (and an arXiv paper's source), with no model and no upload. The reader shows it in a Glossary tab and as hovers on the page; terms can be added, edited, hidden and regenerated, and **Add to glossary** sits in the selection bubble.
- **Project glossaries**: a project keeps its own notation, with suggestions from the papers it cites grouped by concept, to adopt or hide in the Glossary panel. Hovering a term or a symbol macro such as `\eta` in the LabShelf editor or the VS Code text editor shows its definition.
- **Insert Symbol Table** (LaTeX) writes a table of the glossary symbols the project uses, as a `tabular` or `nomencl` / `glossaries` entries, and marks it out of date when the glossary changes.
- A Space's Glossary tab suggests terms from its papers and linked projects, grouped by concept.
- **Settings > AI > Glossary**: Off, On demand or Automatic, with its own connection and model. Refine with AI sends only candidate sentences and symbols, never the PDF; after papers are added, LabShelf asks once per batch.
- A rewritten Marketplace page.

## 0.0.5

- **Settings > Tools** manages every program LabShelf runs: which copy is in use, a System or LabShelf choice per tool, install, test and remove, libraries, a portable R, a guided Wolfram Engine install and caches.
- **AI settings by function**: connections and keys per app, a chosen embedding model and count for live Similar papers, and a pix2tex test and install.
- Notes cells: Python, R and Mathematica keep every printed line, stderr, figure and full traceback, run in the note's folder, show running or queued with Stop while they run, and report errors at the code's own line numbers.
- Equations inserted from a note or a paper show when they are out of date and pick the equation that was asked for; inline math results stay in the sentence.
- Decks and posters: inserted images show on the stage and in Present, HTML talks and posters print one slide per page, and new LaTeX talks build under XeLaTeX, LuaLaTeX and pdflatex.
- Consult windows manage focus and placement, F6 and Shift+F6 move between the manuscript and its consult windows, and **LabShelf: Consult…** opens with Cmd/Ctrl+Alt+K.
- Light themes in every LabShelf view, with readable primary and danger buttons.
- Fixes: fast typing and saving in the LabShelf source editor keeps every character, `labshelf.bib` follows library edits without a save, generated BibTeX escapes special characters, LaTeX figures and tables keep the user's data and add the packages they need, drawings build again, and characters a font lacks are reported instead of vanishing from the PDF.

## 0.0.4

- Fixes: papers get their text layer and are indexed again (the PDF reader failed to load them inside VS Code), and an equation's number no longer overlaps the step marks beside it in notes.
- **Insert from Note** is easy to reach: from the Command Palette, the LabShelf editor's ⋯ menu and the consult chooser.
- Messages in the LabShelf editor for `.tex` and `.typ` files are visible; they were drawn without their styles.
- A new Marketplace page with short demos of each part of LabShelf.

## 0.0.3

- Import a library from Zotero, Mendeley, Paperpile, BibTeX, RIS or CSL-JSON, with a preview before anything is written; papers left without a PDF can look for an open-access copy.
- Export the library or a folder as a zip with BibTeX, RIS, CSL-JSON, Zotero RDF, the PDFs (highlights embedded) and notes as Markdown.
- Redesigned Settings: categories with search, Account and a new Tools category, a Reset beside each changed setting.
- Sharing a project, a folder or a Space opens one share dialog.
- The consult window resizes from any edge, zooms smoothly and opens through a compact quick-open search bar.
- A notes file's side column has a Console over the note's sessions and a Format tab.
- Exporting to Word, Markdown or HTML offers to install pandoc when it is missing.
- The reader finds references and the outline in PDFs without hyperref, and a reader theme colours only the paper.
- With no library chosen, the Library sidebar shows a welcome view instead of a first-run quick pick.
- Fixes: large papers open in the consult window, a restored consult tab finds the PDF viewer, build previews work without a PDF and build problems say what failed.

## 0.0.2

- Available on macOS (Apple silicon and Intel), Windows (x64 and Arm) and Linux (x64 and Arm).

## 0.0.1

- First release on the Visual Studio Marketplace.
