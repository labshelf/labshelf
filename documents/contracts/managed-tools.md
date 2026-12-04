# Contract: managed tools

Read when you change where the managed TeX, Python or pix2tex lives, their lock, how a build finds TeX, or how Python or pix2tex is installed.

The helper, the VS Code extension and the terminal app ship separately but share one managed TeX, one managed Python, one managed pix2tex and one managed chrome-headless-shell per user, in `tex/`, `python/`, `pix2tex/` and `chrome/` under the shared tools folder. Two apps can install at once, so every app follows the lock and layout below.

## Layout

### TeX

`tex/` holds `tinytex/`, `texlive/` (scheme-full, installed with install-tl), `user/` (TEXMFHOME, TEXMFVAR and TEXMFCONFIG of the TeX Live install), `tinytex-packages.txt`, `.staging-<kind>-*/` and `.lock`. A tree counts as installed once it has a `bin/<arch>/` folder. Installers build in a staging folder and move the tree in only when it is complete. When both trees exist, `texlive/` is used. The release year comes from the tree's `release-texlive.txt`.

Downloads are verified: TinyTeX is pinned by SHA-256. install-tl is checked against CTAN's SHA-512 file, and that file against its OpenPGP signature by a pinned TeX Live key. A download that fails a check is not installed.

PLATFORM: on macOS the helper removes the quarantine attribute from the TinyTeX folder after install and on first use, so macOS does not block its binaries.

### Python

`python/` holds a python-build-standalone `install_only` tree (interpreter at `bin/python3`, or `python.exe` on Windows), SymPy and mpmath in its `site-packages`, `.pin.json`, `.staging-python-*/` and `.lock`. A Python counts as installed once the interpreter and `sympy-<version>.dist-info` exist. The system Python is never used.

The pin holds the python-build-standalone release, the CPython version and, per OS and architecture, an archive URL with its SHA-256, plus the SymPy and mpmath wheels by SHA-256. `.pin.json` records the pin the tree was installed from. Downloads are verified before anything is unpacked; the wheels are unzipped into `site-packages` by the helper itself, without pip. The installer builds in a staging folder and replaces the old tree only when the new one is complete, so a failure before the swap changes nothing.

PLATFORM: on macOS the install removes the quarantine attribute from `python/`.

### pix2tex

`pix2tex/` holds `venv/` (a venv of the managed Python, interpreter at `venv/bin/python3`, or `venv/Scripts/python.exe` on Windows), `weights/` with `weights.pth` and `image_resizer.pth`, `pix2tex-pin.json` (`{ version }`), `.staging-pix2tex-*/` and `.lock`. It counts as installed only when `pix2tex-pin.json` names the pinned version; a venv or weights without it are not an install. The system Python is never used or changed.

The pin (`equations/pix2texPin.ts`) holds pix2tex 0.1.4 with CPU-only PyTorch and, per OS and architecture, a requirements file in `equations/node/pix2tex-requirements/<platform>.txt` and the approximate total download: `darwin-arm64` (about 350 MB), `darwin-x64` (about 440 MB; torch 2.2.2, the last with Intel macOS wheels, with numpy below 2), `linux-x64` (about 510 MB), `linux-arm64` (about 445 MB) and `win32-x64` (about 400 MB). A platform with no entry, or a null one, has no install offer. Every line of a requirements file pins one package with `==` and its SHA-256 hashes, including every transitive dependency; Linux and Windows files name the PyTorch CPU index with PyPI as the extra index. The files are generated with `uv pip compile --only-binary :all: --generate-hashes` for the managed Python's minor version, as each file's header records. The weights are `weights.pth` and `image_resizer.pth` of LaTeX-OCR's GitHub release `v0.0.1`, each pinned by URL and SHA-256.

The install runs under `pix2tex/.lock`. It installs the managed Python first when that is missing, then, in a staging folder: `python -m venv` with the managed Python, `pip install --require-hashes --no-deps -r <platform file>` with binary wheels only and pip's user configuration ignored, and the download of each weight, verified against its SHA-256. Only then are `venv/` and `weights/` moved into place, replacing an older install, and `pix2tex-pin.json` written last. A failed step, a hash mismatch or a cancel rejects the install and leaves no venv, weights, marker or staging folder; the status stays missing.

Every build that ships the provider and runner copies `pix2tex_worker.py` and `pix2tex-requirements/` beside the compiled module (the VS Code build puts both in `out/`), because they are found through `__dirname`. The standalone helper binary has no such folder: it writes both from its embedded copies to `<dataDir>/pix2tex/` and hands those paths to the runner and provider. In the browser, the card's `installHelper` offer (no helper, or one without the `ocr` capability) opens the extension's options page, where the helper is set up. The worker reads the weights from the folder in `LABSHELF_PIX2TEX_WEIGHTS`, which the runner sets for the managed install; for a Python from the setting `labshelf.equations.pix2texPython` or from the system it is unset and pix2tex uses its own weights. The runner picks the interpreter in that order: the setting, the managed install, then a system Python that imports `pix2tex`.

### Chrome

`chrome/` holds `<version>/` (the unpacked chrome-headless-shell zip of one Chrome for Testing Stable version), `chrome-pin.json` (`{ version, sha256 }`) and `.staging-chrome-*/`. It counts as installed once `chrome-pin.json` names the pinned version and the pinned executable exists inside `<version>/`. Deck PDF export uses it after a system Chromium; it is downloaded only when the user accepts the install.

The pin holds the version and, per OS and architecture (`darwin-arm64`, `darwin-x64`, `linux-x64`, `win32-x64`; Linux on ARM has no build), the zip URL, its SHA-256 and the executable path inside the zip. The install runs under the shared tools folder's `.lock`: it verifies the download before unpacking, unpacks into a staging folder, checks the executable, replaces `<version>/` and writes `chrome-pin.json` last, so a failure leaves no installed version.

PLATFORM: on macOS the install removes the quarantine attribute from `chrome/<version>/`.

### Pandoc

`pandoc/` holds `<version>/` (the unpacked archive of one pandoc GitHub release), `pandoc-pin.json` (`{ version, sha256 }`) and `.staging-pandoc-*/`. It counts as installed once `pandoc-pin.json` names the pinned version and the pinned executable exists inside `<version>/`. Exporting a project to Word, Markdown or HTML runs the pandoc the stored choice names (see [Preferences](#preferences); Automatic: one on PATH, then the managed one); when none fits, VS Code offers the install with its download size and a link to pandoc.org, and downloads only when the user accepts.

The pin (`writing/project/node/managedPandoc.ts`) holds the version and, per OS and architecture (`darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64`, `win32-x64`; `win32-arm64` uses the x86_64 build), the archive URL, its format (zip or tar.gz), its SHA-256, its size and the executable path inside it. The install follows the same steps as Chrome's, through the same pinned-tool installer (`latex/node/pinnedTool.ts`): the shared `.lock`, the download verified before unpacking, the executable checked, `<version>/` replaced and `pandoc-pin.json` written last.

PLATFORM: on macOS the install removes the quarantine attribute from `pandoc/<version>/`.

## Lock

Only LabShelf apps change `tex/`, `python/`, `pix2tex/`, `chrome/`, `pandoc/` and `r/`, and only while they hold that folder's `.lock` (`chrome/` and `pandoc/` use the `.lock` of the shared tools folder; `r/` holds its own, and on macOS and Linux its folder may be outside the tools root, see [R](#r)). An app creates it exclusively with the JSON `{ pid, operation, startedAt }` and removes it when the change ends, whether it succeeded or failed.

- A lock is stale when its `pid` is not a running process, or when its content is not that JSON and the file is older than 15 minutes, the wait limit every app uses. An app takes over a stale lock and logs its content.
- Otherwise it waits, up to that limit, then fails with an error naming its operation and the holder.
- After taking the lock an app looks at the folder again, so what another app installed during the wait is not installed twice.

TeX, Python, R, pix2tex, Pandoc and Chrome installs, removals, package and library installs and the rollover reinstall run under the lock. Reading the status and resolving latexmk do not.

## TeX resolution

A build uses the TeX the user's choice names (see [Preferences](#preferences)): under Automatic a TeX found on the system first, then the managed TeX, and TeX is reported as missing when neither exists. A system TeX is never changed: no package installs, no updates. When a build stops on a missing file and the TeX in use is the managed TinyTeX, the core build asks tlmgr for the providing package, installs it and builds again, up to a fixed number of rounds; a system TeX in use gets no package installs, even when a managed TeX also exists. A full TeX Live has every package.

## Preferences

`preferences.json` at the root of the shared tools folder holds, per machine, which copy each tool uses: `{ "version": 1, "tools": { "<id>": "system" | "labshelf" } }` with ids `tex`, `python`, `r`, `wolfram`, `pandoc` and `chromium`. A missing id, a missing or unreadable file, or an unknown value reads as `automatic`, which is not written. Apps replace the file whole through a rename, so a reader never sees half of it. VS Code, the Helper and the terminal read it at each resolution, so a change applies to the next build or run.

- Automatic: the copy found on the system, else LabShelf's.
- System: only the system copy; none found means the tool is missing.
- LabShelf: only LabShelf's copy; when it is not installed the tool is missing and the usual install offer appears.

An explicit path (the `cells.*Path` settings, `LABSHELF_CHROMIUM`) still wins over the choice. pix2tex has no choice: it runs only from its own environment, then a Python that the pix2tex runner finds.

Resolution per tool: TeX through the managed TeX provider (`latex/node/managedTex.ts`), Python and R through `locateTool` with the managed copy passed in (R has no managed copy yet), pandoc through its provider's `resolve`, Chromium through `findSystemChromium`.

A choice is strict. Under System (or LabShelf) a missing copy is never replaced by the other one: `locatePreferredTool` returns a `ToolChoiceUnmet`, the cell fails with "<Tool>: the system copy is chosen but none was found. Change it in Settings > Tools." (the LabShelf wording asks to install it), and a LaTeX build under System returns `toolchain-missing` with reason `choice-unmet` instead of offering a LabShelf TeX it would not use. The one exception is Python under LabShelf: a missing managed Python reports `missing`, so the run offers to install exactly that copy.

## Uninstall

The Settings tab removes a managed copy only while it can take that copy's lock (`tex/.lock`, `python/.lock`, `pix2tex/.lock`, `r/.lock` in LabShelf's R folder, or the shared folder's `.lock` for `chrome/` and `pandoc/`). A lock held by a live process refuses the removal with "In use" instead of waiting. Under the lock everything in the copy's folder except `.lock` is deleted; the empty folder goes once the lock is released. Removing the managed Python leaves pix2tex's venv without its base interpreter, so pix2tex fails its Test until it is reinstalled.
## Python install

The helper binary installs the shared Python with `--install-python`, printing progress and exiting non-zero on failure. The browser can also ask for it with `installPython` ([helper.md](helper.md#messages)). The installers offer it as an unchecked choice, and a failure there never fails the helper install: the Windows setup task `installpython`, the macOS package choice "Python for calculations", and `install.sh --with-python` in the Linux tarball.

## Rollover

TRAP: once a year the package repository moves to the next TeX Live release and tlmgr refuses every repository action. TinyTeX is then reinstalled without asking, and its packages are installed again from `tinytex-packages.txt`. A full TeX Live stays unchanged until the user confirms its reinstall.

## R

LabShelf's R lives in one folder, decided only by `managedRFolder` (status, size, Remove, Reveal, cells and Tests all use it): `<toolsRoot>/r/`, except on macOS and Linux when that path has whitespace, because R's Makeconf splits its prefix at spaces and no compiled package builds (`Makeconf:11: …/Library/Application: No such file or directory`). macOS then uses `~/Library/LabShelf/r/` (its tools root is under Application Support, so in practice always), Linux `~/.labshelf/r/`; Windows keeps `<toolsRoot>/r/`. When even that folder has whitespace (a home folder with a space) the row is not installable and Install refuses with that reason. The folder holds `micromamba` (`micromamba.exe` on Windows), `root/` (micromamba's root prefix and package cache), `env/` (the R environment) and `r-pin.json` (`{micromamba, sha256, rBase}`, written last). The micromamba binary is pinned per platform with its SHA-256 in `qmd/compute/rPin.ts` (release 2.10.0-0 from `mamba-org/micromamba-releases`) and verified on download; on macOS the quarantine attribute is removed with `xattr -drs`, which leaves symlink targets alone so a dangling link in the environment raises no error. r-base is pinned to 4.5.3, the newest 4.5.x on conda-forge, because conda-forge builds its `r-*` packages for the 4.5 series. The install holds `withToolLock` on the R folder itself (`r/.lock`; on macOS that folder is outside the tools root, so the shared lock would not cover it, and Remove takes the same lock) and runs `micromamba create -y -p env -r root --no-rc -c conda-forge --override-channels r-base=<pin>`; no admin rights are needed, and it takes about 1 GB on disk. Every micromamba run leaves `CONDARC` and `MAMBARC` out of its environment, since either makes `--no-rc` abort with "Incompatible configuration". The status reads the pin file and `env/bin/Rscript` (`env\Scripts\Rscript.exe` on Windows) without a lock. Cells, the row's Test and its version run it as `micromamba run -p env -r root Rscript …` (`launchRscript`), so the environment's activation sets compilers and, on Windows, DLL folders. The copy's size counts each hard-linked file once (micromamba links its package cache into `env/`). The R row's choice applies once this copy exists in the drivers.

## Libraries

The Tools rows of Python, R and TeX list the libraries of the copy in use (`tools.libraries`), and change them by name (`tools.library` with `install` or `remove`). Names must match `isLibraryName` (letters, digits, `._-`, starting with a letter or digit), and every program runs from an argument array, never a shell.

- LabShelf Python: `python -m pip list --format json`, `pip install <name>`, `pip uninstall -y <name>` in the managed environment.
- System Python: listed only, "Managed outside LabShelf".
- LabShelf R: `micromamba install -y -p env -r root --no-rc -c conda-forge --override-channels r-<lowercase name> r-base=<pin>` (r-base passed so the solver never moves R) and `micromamba remove -y … r-<name>`; when micromamba answers that the package is not found, or "Could not solve for environment specs" (no build for the pinned R), `install.packages(<name>, repos = CRAN, type = "source")` through `micromamba run`, which compiles with the environment's toolchain. The list joins `micromamba list --json` with `installed.packages()`, base packages left out.
- System R: the first folder of `R_LIBS_USER`, created when missing; the row warns that this changes the user's R.
- TeX: the count of installed packages from tlmgr; Install all packages stays the TinyTeX action, and missing packages install during a build.

## Wolfram Engine

LabShelf never downloads the Wolfram Engine (Wolfram's terms allow copies only from Wolfram). The row guides the user: open https://www.wolfram.com/engine/ (Wolfram's own `brew install --cask wolfram-engine` and `winget install WolframEngine` are shown to copy, never run), Detect (a re-scan), Activate (the host opens a terminal running `wolframscript -activate`; a host without terminals, the Helper, shows the command instead), and Check licence (`WolframKernel -licenseinfo` with a time limit; a nonzero exit or zero counts means not activated). Test checks the licence first, then runs `1+1` with a 30 s limit. The row names the product from wolframscript's path (Wolfram Engine, Mathematica or Wolfram; `wolframProduct`) in the licence and Test messages, and shows the kernel's Wolfram Language version: the `CFBundleShortVersionString` of the outermost `.app` around wolframscript's real path on macOS, the version folder of the path on Windows and Linux, else the version wolframscript prints. The licence note links https://legal.wolfram.com/terms/wolfram-engine/.

wolframscript is searched on PATH, then `/Applications/{Wolfram Engine,Mathematica,Wolfram}.app/Contents/MacOS`, `/Applications/Wolfram Engine.app/Contents/Resources/Wolfram Player.app/Contents/MacOS`, `/usr/local/bin` and `/opt/homebrew/bin` (macOS); `/usr/local/Wolfram/<product>/<version>/Executables` and `/opt/Wolfram/<product>/<version>/Executables` (Linux); `Program Files\Wolfram Research\<product>[\<version>]` (Windows). The kernel is found beside wolframscript's real path, or in the outer app's `Contents/MacOS` when wolframscript sits in the bundled Wolfram Player app.
