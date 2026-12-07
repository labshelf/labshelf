# LabShelf

[![VS Code Marketplace](https://vsmarketplacebadges.dev/version-short/LabShelf.labshelf.svg?label=VS%20Code%20Marketplace&color=1f6feb)](https://marketplace.visualstudio.com/items?itemName=LabShelf.labshelf) [![Open VSX](https://img.shields.io/badge/Open%20VSX-LabShelf-C160EF?logo=eclipseide&logoColor=white)](https://open-vsx.org/extension/LabShelf/labshelf) [![License: AGPL-3.0](https://img.shields.io/github/license/labshelf/labshelf)](https://github.com/labshelf/labshelf/blob/main/LICENSE) [![Discord](https://img.shields.io/badge/Discord-join-5865F2?logo=discord&logoColor=white)](https://discord.gg/TE8nbeZdxf)

**Turn the papers you read into the work you write.**

**[Install LabShelf from the VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=LabShelf.labshelf)**, or search for **LabShelf** in the Extensions view of VS Code. Using Cursor, Windsurf or VSCodium? [Get it from Open VSX](https://open-vsx.org/extension/LabShelf/labshelf).

LabShelf brings your paper library, computational notes and LaTeX or Typst manuscripts into VS Code. Keep the passage behind a citation and the calculation behind an equation within reach as you write.

![LabShelf tour: library, a note solving an equation from a paper, citing a highlight, consulting code, a generated TikZ figure and the outline](packages/vscode/marketplace/tour.gif)

Built for researchers and students who work with papers, equations and code. Your library lives in a folder you choose, with notes in Quarto Markdown and manuscripts in LaTeX or Typst.

## Remember why you cited it

Months after reading a paper, a reference alone may not tell you why it mattered. Cite a specific passage, page or note, then hover the citation in your source or compiled PDF to recover that context and open the paper where you need it.

LabShelf keeps your project's `labshelf.bib` in sync with the library papers you cite.

![Highlighting a paper, citing the highlight and hovering the citation](packages/vscode/marketplace/gif-1-paper-to-manuscript.gif)

## Consult without leaving your manuscript

Check a paper, compare another `.tex` file or inspect your code in a floating window over the manuscript. Cite a passage, edit the consulted file or insert a code listing linked to its source, while keeping your draft in view.

![Consulting a paper, a .tex file and code in floating windows](packages/vscode/marketplace/gif-2-consult.gif)

## Develop the result before you write it up

Work through a derivation with rendered math and executable Python, R or Mathematica cells in the same note. Bring equations, figures and tables from a paper into your notes with a link back to the source page.

Insert an equation or a cell's mathematical output into a LaTeX manuscript with a link to its note. When the note changes, compare the versions and choose when to update the manuscript.

![An equation from a paper, computed in a note and inserted into the manuscript](packages/vscode/marketplace/gif-3-living-note.gif)

## Write together, live

Bring coauthors into a shared writing project. Edit together with live cursors, discuss passages in comments, review suggested edits and keep the conversation in a project chat.

![Two coauthors editing the same manuscript live](packages/vscode/marketplace/gif-4-collaboration.gif)

## Take your research to the talk or poster

Prepare slides and posters in HTML or LaTeX (beamer, tikzposter). Use the visual workspace to organize slides or poster blocks, present with speaker notes and check a poster before printing.

![Building slides and a poster](packages/vscode/marketplace/gif-5-slides-poster.gif)

## More of your workflow, connected

- **Turn tables into figures.** Build a chart from a LaTeX table and insert it as editable TikZ source.

  ![A chart drawn from a LaTeX table, written into the source as TikZ](packages/vscode/marketplace/and-more-tikz.png)

- **Start writing in Typst without a separate compiler installation.** Preview your PDF as you type.

  ![A Typst manuscript with its PDF beside the source](packages/vscode/marketplace/and-more-typst.png)

- **Bring your existing library.** Import from Zotero, Mendeley or Paperpile, or add papers from PDFs, DOIs and links. Organize them with folders, reading status and search.
- **Read scanned papers too.** Local OCR makes scanned PDFs searchable.
- **Keep a research topic together.** Spaces gather papers, projects, notes and dates without duplicating them.
- **Prepare work for submission and sharing.** Export a PDF or an arXiv source bundle, convert manuscripts to Word, Markdown or HTML with Pandoc, and export annotations as Markdown.

## Keep control of your work

Your PDFs, notes and manuscript sources stay on your computer. Use your own folder sync tool to move the library between devices; live project collaboration is available when you want to write with others.

AI features are optional and use your configured provider and API key. Content used by those features is sent to that provider.

## Getting started

1. [Install LabShelf from the VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=LabShelf.labshelf).
1. Open the LabShelf view in the Activity Bar.
1. Choose where your library lives.
1. Add a paper with **LabShelf: Add Paper** or **LabShelf: Add Paper by DOI or Link…**, or create a project from **LabShelf: Browse Templates…**.

Already have a reference library? Run **LabShelf: Import Library from Zotero, Mendeley or Paperpile…** from the Command Palette.

For a first workflow, highlight a passage in a paper and cite it in a writing project. Hover the citation to see the source context return.

## Requirements

- VS Code 1.106 or later.
- To build LaTeX projects, a TeX installation. LabShelf uses the one already on your computer, or can install TinyTeX or TeX Live for you. The Typst compiler is included; fonts and imported packages download as needed.
- To run code cells, the matching interpreter (Python, R or WolframScript).
- Word, Markdown and HTML manuscript export uses Pandoc; LabShelf can offer to install it.

## Community

Questions, bug reports and ideas are welcome on the [LabShelf Discord](https://discord.gg/TE8nbeZdxf). LabShelf is early and built by one person, so honest feedback helps a lot.

## Also available

LabShelf also comes as a browser extension and a terminal app, working on the same library folder. See [labshelf.org](https://labshelf.org).

## License

[AGPL-3.0](https://github.com/labshelf/labshelf/blob/main/LICENSE). Source: [github.com/labshelf/labshelf](https://github.com/labshelf/labshelf). Issues: [github.com/labshelf/labshelf/issues](https://github.com/labshelf/labshelf/issues).

## Contributing

Bug reports, ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for how to build LabShelf and where the guidance for each kind of change lives.
