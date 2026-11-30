# LabShelf for VS Code

LabShelf is a research workspace for people who read papers with equations, work with code and write in LaTeX or Typst. It keeps your papers, notes, calculations and manuscripts in one place inside VS Code, and remembers how each one connects to the others.

Everything is stored as plain files in a folder you choose. Nothing is uploaded unless you share a project, and your own sync tool can move the library between computers.

## Library

- Add papers from a PDF, a DOI or a link. LabShelf fetches the metadata, and you can record a paper before you have its PDF.
- Read in a built-in PDF reader with highlights, notes, citation hovers and back/forward navigation.
- Organise papers in folders, track reading state (Unread, Reading, Done) and search the whole library.
- Make scanned PDFs searchable with OCR, which runs on your computer.
- Export annotations to Markdown and generate BibTeX.

## Writing

- `.tex` and `.typ` files open in the LabShelf editor, with the built PDF beside the code and two-way jumps between source and PDF.
- Cite from your library with completion. A citation can point at a page, a highlight or a note, and hovering it shows what it cites.
- Insert code from your repositories as listings that know where they came from. You are told when the code changes, and the listing updates only when you ask.
- Link figures, tables and numbers produced by your analysis code, and see when they are out of date.
- Mark versions, compare builds, check a manuscript before submitting, and export to PDF, arXiv zip, Word, Markdown or HTML.
- Make talks and posters, in HTML or LaTeX (beamer, tikzposter), with a visual editor, presenter view and print checks.

## Notes and notebooks

- Notes are plain Quarto (`.qmd`) files with math, drawings and charts.
- Code cells in Python, R or Mathematica run like a notebook, using the interpreters installed on your computer.
- Copy a numbered equation, figure or table from a paper into a note, with a link back to its page.

## Collaboration

- Share a writing project with coauthors for live editing, comments, suggested edits and a project chat.
- Share a library folder or a deck by link.

## Spaces

A Space gathers papers, projects, notes, discussions, dates and a glossary around one topic. Spaces are optional, and a paper or project can belong to several of them without being copied.

## Getting started

1. Open the LabShelf view in the Activity Bar.
2. Choose where your library lives.
3. Add a paper with **Research: Add Paper** or **Research: Add Paper by DOI or Link…**, or create a project from **Research: Browse Templates…**.

## Requirements

- VS Code 1.106 or later.
- To build LaTeX projects, a TeX installation. LabShelf uses the one already on your computer, or can install TinyTeX or TeX Live for you. Typst works without installing anything.
- To run code cells, the matching interpreter (Python, R or WolframScript).
- The research chat is optional and uses your own AI provider API key.

## Also available

LabShelf also comes as a browser extension and a terminal app, working on the same library folder. See [labshelf.org](https://labshelf.org).

## License

[AGPL-3.0](https://github.com/labshelf/labshelf/blob/main/LICENSE). Source: [github.com/labshelf/labshelf](https://github.com/labshelf/labshelf). Issues: [github.com/labshelf/releases](https://github.com/labshelf/releases/issues).
