# Findings from the first attempt (2026-12-07)

The first attempt stopped at the context budget before recording. What it established:

## Environment (scratch, not durable)

- Test VS Code 1.149.0 from @vscode/test-electron (the guard hook refuses the installed app). Re-download with @vscode/test-electron if the scratch dir is gone.
- Demo library: `node website/tools/fetchDemoLibrary.mjs <scratch>/lib`. It already has papers in folders (Language models/Reasoning, Language models/Foundations, Alignment, Clinical NLP) and one LaTeX project, `llm-reasoning-notes`.
- Build: `node scripts/agents/run.mjs build vscode`.
- Tools: `/Applications/Wolfram.app/Contents/MacOS/wolframscript` works (not on PATH), `/opt/homebrew/bin/python3` has numpy and matplotlib, latexmk in `/Library/TeX/texbin`. No `typst` binary on PATH (LabShelf bundles the compiler). pix2tex is not installed.
- The recorder opens a CDP port, so it runs outside the sandbox. A long-running exploration server was refused by the permission classifier; every probe pays a full VS Code relaunch (~15 s).

## Code already changed

- `website/tools/record/vscode/host.mjs`: `launchHost` takes an optional `settings` object merged into the recording profile (used for `labshelf.cells.wolframscriptPath` and `labshelf.cells.pythonPath`). Not yet exercised by a run; no typecheck run.

## Per beat

1. All papers: `openList` in `libraryTakes.mjs` (List tab, then "All papers") already shows papers in folders.
2. Details + edit: click `.paper-row-main`, `.detail-head` opens; the `organize` take adds a tag (`.tag-add`) and sets "Mark as Reading".
3. Share: command "LabShelf: Share Folder as Link…". Unverified whether the dialog needs a relay set up first.
4. Equation → note → cells: reader equation-box tool (drag a box, popover shows LaTeX "From the arXiv source · Eq. (n)" and Copy LaTeX; arXiv path works without pix2tex, untested, needs network). A note's Insert panel has "From paper…". Suggested paper DPO (`rafailov2023direct`): Mathematica `Solve` the optimal-policy equation for r; Python plots the Bradley–Terry sigmoid for several β.
5. All templates: command "LabShelf: Browse Templates…"; a My template is `<library>/templates/<id>/template.yaml` with `files/`.
6. All projects: command "LabShelf: All Projects". No Typst project exists: seed `projects/<id>/labshelf.yaml` with `format: typst`, `main: main.typ`, plus `main.typ`.
7. Cite a highlight: the `manuscript` take in `writingTakes.mjs` (`\cite{wei`, pick the highlight row); hover the key for the popup.
8. Consult code + cite: commands "Consult…" and "Insert into Manuscript…"; the demo project has no code file, seed one.
9. Create figure: the source editor's figure editor (Drawing, Functions, Data) writes TikZ/pgfplots in a `figure` environment; the button that opens it was not found yet.
10. Centre outline: the document map `.ls-docmap-row` between source and PDF; hovering a dash opens the outline. See the `editor-map` shot in `manualTakes.mjs`.
