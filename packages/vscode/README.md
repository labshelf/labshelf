# LabShelf for VS Code

Read papers, keep living notes and write in LaTeX or Typst, in one local-first research workspace that remembers how everything connects.

![LabShelf in VS Code: the library sidebar and a LaTeX manuscript with its built PDF beside the source](marketplace/overview.png)

Everything is stored as plain files in a folder you choose. Nothing is uploaded unless you share a project.

## From paper to manuscript

Highlight a passage, cite the highlight in your manuscript, and hover the citation to see exactly what it cites. Your `.bib` file updates itself.

![Highlighting a paper, citing the highlight and hovering the citation](marketplace/gif-1-paper-to-manuscript.gif)

## Consult without leaving your manuscript

Open a paper, another `.tex` file or your code in a floating window over the manuscript. Cite a page, make an edit, or insert a listing that stays linked to its source.

![Consulting a paper, a .tex file and code in floating windows](marketplace/gif-2-consult.gif)

## Living notes

Pull an equation from a paper into a note, work on it in Python, R or Mathematica cells, then insert the result into your manuscript, linked back to the note.

![An equation from a paper, computed in a note and inserted into the manuscript](marketplace/gif-3-living-note.gif)

## Write together, live

Share a writing project with coauthors for live editing, comments, suggested edits and a project chat.

![Two coauthors editing the same manuscript live](marketplace/gif-4-collaboration.gif)

## Talks and posters

Make slides and posters in HTML or LaTeX (beamer, tikzposter) with a visual editor, presenter view and print checks.

![Building slides and a poster](marketplace/gif-5-slides-poster.gif)

## And more

- Charts from tables become TikZ.

  ![A chart drawn from a LaTeX table, written into the source as TikZ](marketplace/and-more-tikz.png)

- Typst works too, with nothing to install.

  ![A Typst manuscript with its PDF beside the source](marketplace/and-more-typst.png)

- A library with folders, reading state and search; add papers from a PDF, a DOI or a link, and keep BibTeX in sync as you cite.
- Make scanned PDFs searchable with OCR, which runs on your computer.
- Spaces gather papers, projects, notes and dates around one topic, without copying anything.
- Export to PDF, arXiv zip, Word, Markdown or HTML, and annotations to Markdown.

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
