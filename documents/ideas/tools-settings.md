# Tools settings

The Tools category of the Settings tab becomes real. It shows every program LabShelf runs or downloads, which copy is in use, and lets the user install, test, choose and remove them, manage their libraries, and clear caches. The "Managed tools", "LabShelf Helper" and "Caches" cards were preview mocks.

Decided with the user (2026-12-04). Everything committed is in English.

## Sources: system and LabShelf

- **System**: installed by the user, in system folders, shared with other programs, updated by the user. No extra disk, has the user's libraries; version unknown in advance and may break.
- **LabShelf**: installed by LabShelf in the shared tools folder (`resolveSharedToolsDir`), pinned and checksum-verified, isolated, LabShelf can update, reinstall and remove it. Works without setup; takes disk and starts with only the basics.

Each row always shows **which copy is in use** (source, version, path). It explains the advantages and drawbacks of the LabShelf copy, and a user who has a system copy can also install the LabShelf copy. A per-tool choice: **Automatic · System · LabShelf**. Automatic = system when found, else LabShelf. The choice is per machine, stored in the tools folder so VS Code, the Helper and the terminal agree (`<toolsRoot>/preferences.json`, documented in contracts/managed-tools). pix2tex has no choice (it needs its controlled environment).

Today the rules differ per tool (TeX: managed always wins; Python cells: system first; Pandoc: managed first; Chromium: system first). The preference replaces these rules; Automatic keeps "system when found" for every tool. TeX change: a found system TeX now wins over a managed one under Automatic — tell the user in the row.

## Rows

| Tool | LabShelf copy | Notes |
|---|---|---|
| TeX | TinyTeX or full TeX Live (existing installers) | Shows kind, year, whether TinyTeX has all packages. Actions: Install all packages (TinyTeX), Switch to full TeX Live, Remove. Rollover unchanged |
| Python | existing managed Python | Libraries (below) |
| R | **new**: portable R from conda-forge through a pinned micromamba (`r-base` pinned to 4.5.3), no admin rights. The folder is `<toolsRoot>/r/`, except that R cannot build packages in a path with a space: on macOS it is `~/Library/LabShelf/r` (the tools root is under Application Support), on Linux `~/.labshelf/r`, and a home folder with a space makes the row not installable. R has its own lock inside that folder | Libraries (below) |
| Wolfram (Mathematica / Wolfram Engine) | cannot be installed by LabShelf (proprietary) | **Guided install of the free Wolfram Engine**: LabShelf never downloads or bundles it. It opens Wolfram's official download page, the user accepts Wolfram's terms and signs in with a Wolfram ID, LabShelf detects it and opens `wolframscript -activate` in a terminal, then Test. A note that the Wolfram Engine licence has its own terms, with a link |
| Pandoc | existing pinned tool | |
| Chromium | existing pinned tool | |
| pix2tex | existing managed install | Status installed / missing / unsupported, plus Test: it reads a sample image of "x+1=2" rendered by TeX and shows the LaTeX it found, with an OK status when it reads the formula and a warning status when it ran but misread it |

Every row: source in use, version, path, size on disk (LabShelf copies), and the actions that apply: Install, Reinstall, Remove, Reveal in folder, Test. When nothing is found: a link to the official download page and the existing path field. Test runs a trivial program (`1+1` or the tool's version command) and reports success or the error; for Wolfram this reveals an inactive or expired licence.

Remove asks for confirmation with the space it frees, and takes the tool lock (`withToolLock`); while the tool is locked (install or use in progress) Remove is disabled with "In use".

## Libraries

- **LabShelf Python**: list, install by name, remove (pip in the managed environment).
- **System Python**: list only, with "managed outside LabShelf".
- **LabShelf R**: list, install, remove; packages from conda-forge (`r-<name>`) through micromamba, falling back to `install.packages` when conda-forge has no such package.
- **System R**: list, install, remove into the user library (`R_LIBS_USER`), with a note that it changes the user's R.
- **TeX**: count of installed packages and "Install all packages"; missing packages keep installing on demand during a build.

## Caches

One row per cache with its size and Clear, plus Clear all: Typst fonts and packages, downloaded dictionaries (never `words.txt`, the user's words), OCR language data, arXiv e-print sources, template caches, Helper build copies. None holds user data; each is downloaded again when needed.

## Apps

The same tab in VS Code and the browser. VS Code runs everything in its extension host. The browser runs it through LabShelf Helper with new helper messages (protocol version bump); without the Helper it shows "Install LabShelf Helper to manage tools". The terminal has no settings UI but honours the same preferences.
