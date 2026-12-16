# Contract: library format

Read when you change a file the library stores on disk, the device-local files, the shared configuration or how conflict copies are merged.

A library is a folder the user owns, moved between devices by their sync tool. Every app, and any older or newer version of it, reads and writes the same files, so a name, a key or a rule here cannot change without breaking libraries already on disk. The file rules of [code.md](../code.md#files) apply to every file below.

## Layout

```
<library root>/
  papers/<folder>/…/<paper id>/    the user's folders, any depth; a folder holding metadata.yaml is an item
    metadata.yaml  paper.pdf  bib.bib (generated)  and the user's attachments, kept and moved with the paper
    notes.qmd                      the paper's notes, see qmd-items.md; created empty with the paper
    glossary.json                  the paper glossary, see Paper glossary below; absent until a term is saved
  projects/<project id>/           a folder holding labshelf.yaml is a project
  templates/<template id>/         My templates, see templates.md
  spaces/<space id>/               see spaces.md
  kits/                            deck Kits, see decks.md#kits
  home.json                        the personal Home desk, see Home below
  .research/
    papers/<paper id>/data.json    the sidecar; synced
    reader-themes.json             the user's custom reader themes, shared by every paper; synced
    editor-prefs.json              the source editor's preferences (typing helpers), shared by both apps; synced
    tmp/ staging/ templates/       scratch the apps rebuild; the user may exclude them from sync
    sources/arxiv/<arxiv id>       cached arXiv e-prints; rebuildable
```

An item is a paper, a repo, a dataset, a web page, a book, a talk or a transcript, told by the `kind` key of its `metadata.yaml`. Every kind uses the same folder, sidecar and notes rules, so "paper" below means an item of any kind unless a rule names a kind.

The browser without a folder keeps the same tree in IndexedDB under the same relative paths.

Paper glossary: `glossary.json` in the paper's folder (`PAPER_GLOSSARY_FILE`, the same name as a Space's glossary in another place) holds the paper's terms in the Space glossary format, `{version: 1, terms, generated?}` ([spaces.md](spaces.md)), and moves with the paper. A missing file is an empty glossary that can be written. A file that is not valid JSON, not an object or of a newer version reads as an empty glossary that is read-only, with the reason shown, and is never written. Writes to one file run one at a time, each on the latest file, and a write that would leave the bytes unchanged is skipped. A paper without a folder has an empty glossary that cannot be written.

An empty `notes.qmd` is a paper without notes. Older versions kept the notes at `.research/papers/<paper id>/notes.qmd`; each app, after its first index on library open, moves such a file into the folder of the paper the index holds: as is when the paper folder has no `notes.qmd` or an empty one, deleted when both hold the same text, and otherwise beside the paper folder's file as a `.labshelf-conflict-<UUID>` copy, which the item-file merge folds in ([Conflict copies](#conflict-copies)). A file whose paper the index does not hold is left in place. The same pass gives every indexed paper an empty `notes.qmd` it lacks.

## Paper identity

- The paper id is the folder name and starts out equal to the cite key. It never changes, also when the paper moves or its cite key is edited. The sidecar is keyed by id and the notes live in the paper folder, so annotations and notes follow the paper and a move orphans nothing.
- A new id is `authorYearWord` (`vaswani2017attention`). The surname comes only from a registry record or the PDF's XMP, never from a guess, and is the last word of the first author's family name, so "Kowalski, Andres M." and "Andres M. Kowalski" give the same key. Authors are stored as "Given Family" from every registry. A new id never collides, case-insensitively, with any paper or folder. Existing ids are never regenerated.
- An item of another kind than paper without an author gets an id from its name: a repo `<repo name><year>` (the year only when known), a web page its host and first title word (`distillpubfeature`), a dataset its title cut at 40 characters, and the others the year and first title word.
- The user may edit the cite key (the Details tab): only `citekey` in metadata.yaml and the bib.bib entry change, never the folder, so the cite key may differ from the id afterwards. An edited key uses only `[A-Za-z0-9_:.-]` (the `labshelf:` link grammar) and must not equal, case-insensitively, another paper's cite key or id; a case-only change of the paper's own key is allowed.
- When two papers share a cite key (a hand edit, a sync), the paper that owns the key (its id equals the key) wins in every lookup, labshelf.bib included; otherwise the smallest id wins. A later paper never replaces the owner's entry, and the generated bibliography reports the shared key (`duplicateKeys`: the key, the id kept and the others) with a `WARN` when labshelf.bib is written.
- Every add path (Add by identifier, a PDF link, a local PDF, a batch) runs one identity check before writing (`findInLibrary`, given to imports as `ImportDeps.findPaper`): the same DOI; the same arXiv id, read from an arXiv id, the paper's `arxiv` key, a `10.48550/arXiv.` DOI or an arxiv.org link on either side; or the same normalised title (20 characters or more) with years at most one apart and the same kind. An item without a kind is a paper, and a paper and a book count as one kind here, the same kind first. An item whose `kind` this version does not know matches by DOI or arXiv id, never by title. Four kinds are identified only by their `sourceIdentity`, never by DOI, arXiv id or title: a repo by its origin (lower-case host, no trailing `/` or `.git`) and commit, so two commits of one origin are two items, the versions of that repo; a web page or a talk by its address without the fragment (a talk without one matches nothing); a transcript by its `sha256`. A match returns `duplicate` with the existing id and writes nothing.

## metadata.yaml

The source of truth for a paper; every paper list is rebuilt from it. Each key belongs to one action, and every other rewrite keeps it, so actions never clobber each other:

- A metadata refresh never touches `status` or `tags`, which are the user's.
- `pdfVersion` belongs to writing `paper.pdf`: set, or removed when the new version is unknown.
- `pdfRequestedAt` belongs to the request-a-copy action. It holds a day; the author's address is never stored.
- `statusChangedAt` belongs to a status change to a different value.
- `trashedAt` (ISO timestamp) belongs to the Trash actions: Move to Trash sets it, Restore removes it, and Delete Forever deletes the folder. Absent means not trashed; it syncs like every metadata key.
- `files` (name to description) belongs to the action that describes files, which also drops names missing on disk.
- `hasPdf` is derived on each device and never written.
- `type` (the BibTeX entry type, lower case: article, book, booklet, inbook, incollection, inproceedings, manual, mastersthesis, misc, phdthesis, proceedings, techreport or unpublished; absent means article and any other value is ignored), `isbn`, `edition` (as the source wrote it, `2`) and `editors` (a list of display names) belong to the metadata refresh and the import, like `journal` and `authors`. `type` is not written for an article.
- `kind` says what the item is: repo, dataset, web, book, talk or transcript. It is not written for a paper, and a `kind: paper` in the file stays. A value outside this set reads as a paper, and a rewrite keeps the key. It is separate from `type`, which only names the BibTeX entry.
- `description` is one line of at most 300 characters saying what the item is, and `descriptionBy` who wrote it: `user`, or the label of a generator (`ai:<model>`). The two are replaced and removed together, by the action that describes the item; a description the user edits gets `user`.
- `source` is the name of the imported file.
- `sourceIdentity` says where an item of another kind than paper came from: a mapping whose fields depend on `kind`. A mapping with a missing or invalid field reads as absent. A rewrite that does not change the kind or the details keeps the mapping as the file holds it. A rewrite that changes details keeps every unknown key of the mapping, and those of a dataset file whose `path` and `sha256` stay the same. A change of kind removes the mapping. Papers and books have no mapping. No link in it carries a user name or password.

  | kind | fields (`?` is optional) |
  | --- | --- |
  | repo | `origin` (https, without query or fragment), `commit` (40 or 64 hex digits), `ref?`, `tag?`, `license?`, `toolchain?` |
  | dataset | `files`: a list of `path` (relative to the item's folder, `/`-separated, never outside it), `bytes`, `sha256`, `columns?` (names), `stored` (whether the bytes are in the folder); `origin?` |
  | web | `url`, `capturedAt` (ISO timestamp), `sha256` |
  | talk | `url?`, `durationSeconds?` |
  | transcript | `tool?`, `model?`, `sha256` |
- `arxiv` (the arXiv id without version, `1602.03837` or `hep-th/9711200`) and `arxivClass` (its primary category, `gr-qc`) belong to the import like `doi`. An arXiv import stores `url` as the unversioned `https://arxiv.org/abs/<id>`; when the arXiv record names a DOI, `journal`, `volume`, `issue`, `pages`, `publisher` and `year` come from that DOI's Crossref record, not from arXiv's free-text `journal_ref` or submission year.

`metadata.yaml` and `bib.bib` are written together. `bib.bib` uses the paper's `type`, or without one `book` for a book, `misc` for every other kind and `article` for a paper, and that type's venue field for `journal`: `journal` for article and misc, `booktitle` for inproceedings, incollection and inbook, `school` for phdthesis and mastersthesis, `institution` for techreport, and none for the other types, whose `publisher` carries it. `url` falls back to the link in `sourceIdentity`, and a repo's tag and commit go to `note`. The summary goes to `abstract`. `arxiv` goes to `eprint` with `archivePrefix = {arXiv}` and `arxivClass` to `primaryClass`. `keywords` lists the paper's keywords then its tags, without repeats ignoring case, and is left out when there are none.

## Files of each kind

Besides `metadata.yaml`, `bib.bib` and `notes.qmd`, the folder of an item added from a source holds:

| kind | files |
| --- | --- |
| repo | none; the files of the commit are in the [device cache](#device-local-files) |
| dataset | `data/` with the stored files under their relative paths |
| web | `page.html` and `page.md` (its readable text as Markdown), or only `page.txt` for a plain text address |
| book | `paper.pdf` when the user gave one |
| talk | none |
| transcript | `transcript.md`, `.txt`, `.json` or `.jsonl`, an exact copy of the user's file |

- A dataset file of at most 25 MiB is copied (`stored: true`). A larger one is only recorded in `sourceIdentity` (`stored: false`), and where it is on a computer stays in that computer's state. Both have a `path` starting with `data/`. A backslash or control character in a name becomes `_`. A name that repeats another ignoring case, or equals `metadata.yaml`, `paper.pdf`, `bib.bib` or `notes.qmd` at any depth, gets a number before its extension (`metadata 2.yaml`), so a user's file never reads as an item. Hidden entries and links in an added folder are left out, and a dataset has at most 5000 files.
- Two datasets are the same item when their sets of file hashes are equal, whatever their titles. A picked folder that holds the library, or lies inside it, is refused.
- `columns` are the first record of a `.csv` or `.tsv` file, at most 500 names; absent when they are all numbers or empty, or when the record is longer than 64 KiB.
- `page.html` is data and no app renders it. It is the page decoded to UTF-8 with a Content-Security-Policy in front that keeps a browser from running its scripts or loading anything remote. The `sha256` of a web page is that of `page.md` or `page.txt`.
- A description copied from the source itself (a README, a page's meta tags) has `descriptionBy: source`.

## labshelf.yaml

A writing project is a folder with `labshelf.yaml`, under `projects/` or registered anywhere else on the device.

- `id` is the project's identity, unique case-insensitively among the device's projects, and never changes. Renaming writes `title` only.
- `kind` is `manuscript` (the default, never written) or `notebook`. Any other value fails the parse, so an app never treats a kind it does not know as a manuscript.
- A notebook's `main` is a `.qmd`, else the first of `notebook.qmd`, `index.qmd` and the other `.qmd` files at the root in alphabetical order. It stores no `format`: an app older than `kind` then refuses the file instead of building the `.qmd` as LaTeX and writing `\\bibliography` into it. Its cited keys are the Pandoc citations (`@key`) of every `.qmd` in the folder, outside code and math; Quarto's cross-reference prefixes (`fig-`, `tbl-`, `eq-`, …) are not keys.
- A shared project syncs `kind`, `format`, `main`, `engine`, `bibliography`, `typst`, `title`, `figures`, `values`, `check`, `target`, `papers` and `libraryFolders`. `id`, `folder`, `archived`, `trashed` and `shared` stay per user ([collaboration.md](collaboration.md)).
- `figures.<path>.run` is a shell command. It runs only after the user confirms that exact command on that machine, never because a synced file says so.
- `papers`: entries with `cited: true` belong to LabShelf, which adds and removes them as the sources cite library papers. Entries without it are the user's and are never removed. The user's entries that name a library paper are written into `labshelf.bib` whether cited or not. A rewrite keeps only `key`, `doi` and `cited`.
- `libraryFolders`: a list of library folder paths (the segments under `papers/` joined by `/`), which LabShelf writes when the user links or unlinks a folder. Subfolders are included, and every paper in them is written into `labshelf.bib` whether the sources cite it or not; only cited keys reach `papers`. A member of a shared project who does not have a linked folder contributes no entries for it.
- LabShelf writes the keys it owns, `libraryFolders`, `check.pages`, `check.words`, `check.countUpTo` and `target.*`, and never writes `figures`, `values` or other `check` keys. A malformed optional key fails the parse, naming the key, and a file that does not parse is never rewritten.
- Registering a folder writes `labshelf.yaml` if it has none and touches nothing else. Deleting a registered project only unregisters it; deleting one under `projects/` removes its folder.

```yaml
id: deep-nets-survey
format: latex
main: main.tex
figures:
  fig/ablation.pdf: { run: python plot_ablation.py, inputs: [plot_ablation.py, results/*.json] }
check: { pages: 9, words: 8000 }
target: { venue: NeurIPS 2027, deadline: 2027-05-15 }
papers:
  - { key: smith2020, doi: 10.1000/xyz123, cited: true }
libraryFolders: [ml/optimization]
```

## Generated files

LabShelf owns these in a project. The first line says so, and edits are overwritten.

- `labshelf.bib`: one entry per cited key that matches a library paper, plus one per library paper the user listed in `papers` and one per paper of the project's `libraryFolders`, whether cited or not, without `file`. Each entry follows the `bib.bib` rule of [metadata.yaml](#metadatayaml): the paper's type, its venue field and `keywords` from its keywords then its tags. It is regenerated when a source is saved and, in VS Code, about a second after a library paper is added, edited, moved, re-keyed or deleted, for every project that loads `labshelf.bib`, lists papers or links folders. A cited key whose paper has left the library keeps its last entry from the file, and the app warns that the paper is no longer in the library; the entry goes once the key is no longer cited. A Typst main that already calls `#bibliography` is left alone. In a shared project see [collaboration.md](collaboration.md#bibliography).
- `labshelf-values.tex`: LaTeX projects with `values:`. Defines `\lsvalue{<file>.<path>}` for each JSON leaf. The main file gets `\input{labshelf-values}` once. It also defines `\lsvalue{<source>.<path>.<key>}` for every leaf of a `values` link's copy ([linked outputs](#values)), so a project with linked values gets the file without `values:`. It is regenerated at each LabShelf build and, on desktop VS Code, whenever `.labshelf/outputs.json` is written (a link created, updated or run), so a build outside LabShelf sees the new values.

## Project folder: `.labshelf/`

Files that travel with a project.

- `checklist.json`: the Checklist's hand-added items. Item ids are unique and never reused. Tasks written in the project's notes are derived from the note files and never stored here ([qmd-items.md](qmd-items.md#project-notes)).
- `citations.json`: what each citation inserted from the library cites, one record per citation occurrence: `{version: 1, citations: [{id, file, key, anchor, scope, createdAt}]}`. `file` is the source file's POSIX path relative to the project folder, `key` the cite key, `createdAt` an ISO timestamp. `anchor` is a `comments.qmd` anchor (`quote`, `prefix`, `suffix`) whose quote is the citation command alone (a quotation placed before it is outside) with up to 32 characters of context on each side. `scope` is `{kind: "paper"}`, `{kind: "page", page}`, `{kind: "highlight", annotationId, page}`, `{kind: "passage", page, text}` (the selected text as prose, `normalizePdfText`, at most 2000 characters) or `{kind: "note", noteId, page?}`; a highlight or note is read by id from the paper, so its current text shows. A citation occurrence has the scope of the newest record of its file and key whose anchor is found around it; a citation without one has no scope. Saving a source file re-finds its records and rewrites their anchors; a record whose command is gone or no longer cites its key is dropped, and records of a file that no longer exists are dropped on the next write. Readers skip a malformed record or a file of another version with a warning and never fail.
- `comments.qmd`: comment threads on the project's text files, one item per comment ([qmd-items.md](qmd-items.md#comments)), anchored by a quote with 32 characters of context on each side. Ids are unique and never reused. A thread whose quote is found nowhere stays listed as detached. It also holds the pending suggestions, after the threads: the text file already holds each suggested text, an insert's item quotes the inserted text and a delete's item keeps the deleted text, and an accepted or rejected suggestion's item is removed. In a shared project the share writes the file from its `comments` and `suggestions` maps and the anchor also holds `start` and `end` ([collaboration.md](collaboration.md#comments)).
- `versions/<slug>/`: a named snapshot (`version.json`, the built `paper.pdf`, `sources/`). The same slug replaces the version. A snapshot is built in a hidden `.<slug>.tmp-*` folder and renamed, so a sync tool never uploads a half snapshot; hidden folders are ignored. `version.json` comes from other machines, so an invalid one skips the folder.
- `writes/<device id>.json`: each device's record of the versions it wrote, read by every device to find divergent versions. A device writes only its own file, so devices never conflict on it. Timestamps in it are not an order across devices.
- `outputs.json`: the sources and links of the outputs of code repositories linked into the manuscripts, `{version: 1, sources, links}` ([linked outputs](#linked-outputs)). Their copies are ordinary files under `outputs/<source>/` in the project folder.
- `glossary.json`: the project glossary, in the same format and with the same reading rules as the paper glossary ([Layout](#layout)). It is shared with coauthors ([collaboration.md](collaboration.md#glossary)).
- `mirror-lease.json`: see [collaboration.md](collaboration.md#mirror-ownership).
- `state.json` is per device and is not read.

Beside `.labshelf/`, in the project folder, `notes/<slug>.qmd` holds the project's notes, as item files ([qmd-items.md](qmd-items.md#project-notes)).

## Sidecar: `data.json`

Annotations, theme, reading position and view mode of one paper. The annotation types are `highlight`, `comment` and `tag`; the paper's notes live in `notes.qmd` ([qmd-items.md](qmd-items.md)).

- Every app writes identical bytes for the same state (key order `annotations`, `theme`, `reading`, `view`, `deleted`; `reading` omitted until first opened, `view` omitted until the reader changes it, `deleted` omitted while empty and sorted by `id`), so two apps never make the sync tool see a conflict.
- `theme` is a preset (`auto`, `light`, `dark`, `sepia`, `high-contrast`) or `custom:<id>`, a theme of `reader-themes.json`. A custom ref whose theme is missing or deleted reads as `auto`; the file is not rewritten for it.
- `view` is `{"scroll": "vertical" | "horizontal" | "wrapped", "spread": "none" | "odd" | "even"}`. It is kept apart from `reading`, which every position save replaces.
- `reading.sidebar` is `{"open", "tab", "width"?, "paperHidden"?}` with `tab` one of `annotations`, `notes`, `glossary`. An app that does not know the tab (an older app reading `glossary`) drops the sidebar state and opens its default sidebar; the retired tabs `thumbnails` and `outline` open the annotations.
- Highlights may carry `style: "underline"` to draw a line beneath the text; absent means a filled highlight.
- A highlight's `content` is the selected text as prose (`normalizePdfText`): a word broken by a line-end hyphen is joined ("be-\ntween" → "between", a capital keeps the hyphen), and every run of whitespace is one space. Quotations, Copy with citation, copied text and passage scopes take PDF text the same way.
- Annotation positions are normalised to the page (0..1), so any app and zoom reads them.
- Removing an annotation leaves a `deleted` marker. Without it a stale copy of the file from another device would bring the annotation back. Markers are dropped after 90 days, so a copy older than that can bring an annotation back; every app keeps them at least that long.
- Copies merge per annotation, the larger `updatedAt` winning; a marker removes its annotation unless the annotation was edited after it. `theme`, `reading` and `view` follow the newer file.

## Reader themes: `reader-themes.json`

The custom reader themes, one list for the whole library, so every app and paper offers the same ones.

```json
{
  "themes": [
    { "id": "c-k3x9a0qz", "name": "Night", "page": "#101820", "ink": "#e0e0e0", "updatedAt": "2026-10-30T12:00:00.000Z" }
  ]
}
```

- `id` is `c-` and 8 lowercase base36 characters; `page` and `ink` are lowercase `#rrggbb`; `name` is 1 to 40 characters.
- Every app writes identical bytes: themes sorted by `id`, keys in the order shown, `deleted` last and only on tombstones, two-space indent.
- Deleting a theme leaves a tombstone (`"deleted": true`, newer `updatedAt`) so a stale copy cannot bring it back. Per `id` the larger `updatedAt` wins.
- An entry with a bad id, colour, name or date is ignored on read; a file that is not JSON reads as empty.
- A theme colours the paper only: the reader paints the pages with `page` and `ink` and takes the find colours and plot filter of the light or dark preset by the page's luminance. The chrome around the pages follows the app's theme.

## Editor preferences: `editor-prefs.json`

The LabShelf source editor's preferences, one file for the whole library, so the VS Code editor and the browser's source tab behave alike.

```json
{
  "typing": {
    "beginEnd": true,
    "boldItalic": true,
    "brackets": false,
    "mathDollar": true
  },
  "selectionPopup": { "contextual": true, "hidden": ["code"], "onClick": true, "trigger": "mouse" },
  "version": 1
}
```

- `typing` switches each typing helper on (`true`) or off (`false`): `mathDollar`, `mathDelimiters`, `brackets`, `leftRight`, `quotes`, `overtype`, `deletePair`, `enterMath`, `wrapSelection`, `boldItalic`, `scripts`, `beginEnd`. A missing helper is on.
- `selectionPopup` (optional) sets the source editor's popup: `trigger` is `mouse` (after a drag selection, the default), `any` (also double clicks and keyboard selections) or `never` (Mod+. still opens it); a stored `shortcut` reads as `never`. `onClick` (default `true`) opens the popup on a plain click: it offers the actions of a citation key, a reference or a drawing block when the click is on one, and insertions that fit the context otherwise. `contextual` (default `true`) shows the actions that depend on what is selected. `hidden` lists the ids of hidden buttons, written sorted, unknown ids kept: `comment`, `viewInPdf`, `emphasis`, `bold`, `math`, `code`, `mathBold`, `mathUpright`, `mathText`, `mathDelimiters`, `underline`, `footnote`, `quotes`, `smallCaps`, `cite`, and the insert ids `insertMath`, `insertCite`, `insertReference`, `insertFootnote`, `insertSection`, `insertDisplayMath`, `insertList`, `insertFigure`, `insertTable`, `insertImage`, `insertEnvironment`, `insertFraction`, `insertSum`, `insertIntegral`, `insertText`, `insertSymbol`, `insertItem`, `insertRow`.
- `notePopup` (optional) sets the notes editor's bubble with the same fields as `selectionPopup`; its defaults are `trigger` `any`, `onClick` `true`, `contextual` `true`, `hidden` empty. Its ids are `bold`, `italic`, `inlineMath`, `inlineCode`, `link`, `heading1`, `heading2`, `heading3`, `paragraph`, `bullet`, `ordered`, `task`, and the insert ids `insertMath`, `insertLink`, `insertHeading`, `insertList`, `insertTask`, `insertDisplayMath`, `insertCodeCell`, `insertTable`, `insertFigure`, `addRow`, `addColumn`.
- A missing or invalid value takes its default; a key is written only once the user changes a setting.
- Every app writes identical bytes: every helper, keys sorted at each level, two-space indent, a final newline. Unknown keys, at the top and inside `typing`, are written back unchanged.
- A file that is not a JSON object, or whose `version` is higher than 1, reads as the defaults and is never written; the app logs a warning.

## Home: `home.json`

The user's personal Home desk, one file at the library root, synced with the library and never shared.

```json
{
  "version": 1,
  "desk": [
    { "kind": "paper", "ref": "<paper id>" },
    { "kind": "space", "ref": "<space id>" },
    { "kind": "note", "space": "<space id>", "ref": "notes/<name>.qmd" },
    { "kind": "task", "id": "1a2b3c4d", "title": "Email the advisor", "description": "About chapter 2", "date": "2026-11-10", "link": { "kind": "project", "ref": "<project id>" } }
  ]
}
```

- `kind` is `paper`, `project`, `space` (a `ref` id), `note` or `thread` (a `ref` path inside the Space `space`), or `task`. A task has an 8-hex `id`, a `title`, and optional `description`, `date` (YYYY-MM-DD) and `link` (`kind` `paper`, `project` or `space`, and `ref`).
- Order is the order on the desk. The desk holds at most 8 entries: pinning or adding past it is refused, and pinning what is already pinned changes nothing. Completing a task removes it.
- A missing file is an empty desk. Unknown keys and entries this version cannot read are kept and written back after the valid ones; a higher `version`, or a `desk` that is not a list, makes the file read-only. A file that is not JSON is not overwritten.
- A pin whose target is gone stays on the desk as missing until it is unpinned.

## Device-local files

What belongs to one device lives outside the library, because a sync tool would copy it to devices where it is wrong or make conflict copies of it.

- Each library has a folder named by its library key: the first 16 hex characters of the SHA-256 of the normalised root (absolute, symlinks resolved, Windows drive letter upper case) so VS Code and the terminal derive the same key. Moving the library gives it a new key.
- The cache side (`$XDG_CACHE_HOME/labshelf`, else the platform default) holds only what is rebuilt: the text index, the OpenAlex citation cache and `sources/<origin>/<commit>/`, the files of each repo item at its commit (`<origin>` is the first 16 hex characters of the SHA-256 of the normalised origin). The cache is rebuilt when it grows stale or a paper's DOI changes, and a cache file that is incomplete reads as missing.
- The state side (`$XDG_STATE_HOME/labshelf`, else the platform default) holds the `device-id` UUID, `projects.json` (absolute paths of project folders registered outside the library; removing a project never removes the folder), `merge-bases/`, `conflict-dismissals.json`, `collab/` ([collaboration.md](collaboration.md)), `shares.json` ([share-link.md](share-link.md)), `mirror.json`, `dataset-files.json`, `ai-key-records.json` and the logs.
- A commit folder in the cache exists only when it is complete; a fetch in progress is a `.partial-<UUID>` folder beside it. It holds plain files: no `.git`, no submodules, and a symbolic link as a text file with its target. When it is missing the commit is fetched again, and nothing in it is ever run.
- Files of the commit whose names the file system takes for one (`README` and `readme`, two spellings of `é`, a file `lib` beside a folder `Lib`) are not in the commit folder, because only one of them would fit, under any of the names. `<commit>.ambiguous.json` beside the folder lists their paths (`{"version": 1, "files": [<path>]}`), and reading one fails with that reason. It is absent when the file system keeps every file.
- `dataset-files.json` says where the dataset files that are not in the library are on this computer: `{"version": 1, "items": {<item id>: {<path in sourceIdentity>: <absolute path>}}}`. A file without an entry counts as missing on this computer.
- The folder of each linked output source on this device, a command of its own and the commands confirmed here: VS Code's `globalState` and `workspaceState`, the browser's extension storage, never the project ([linked outputs](#per-device)).
- `mirror.json` is VS Code's mirror hash table for [remote library](remote-library.md): `{"version": 2, "generation": string, "rows": {<row path>: {hash, size, kind}}}`, what this device last pushed to the Mirror. A file that does not parse reads as missing, and a different Mirror `generation` (a cleared Mirror or a store change; a relay rotation keeps it) resets the table; either way the next run pushes every row again. Turning Remote access off deletes the file.
- `ai-key-records.json` is at the device state root, not per library: the records of which app holds an AI key for which provider, each `{provider, app, date}`, and per app the providers the user chose not to use here. It never holds a key, part of one or a hash. VS Code reads and writes it; the browser reaches it through the Helper ([helper.md](helper.md)).
- An empty `XDG_*` variable counts as unset. The browser keeps the same state in its own stores.

## Conflict copies

A sync tool that sees two devices change one file keeps both and renames one. LabShelf recognises the names of Syncthing, Nextcloud, Dropbox and rclone bisync, and the apps' own `.labshelf-conflict-<UUID>` copies. Other tools (Google Drive, OneDrive, iCloud) are recognised only inside writing projects, by content: a new text file that matches a known version of a sibling or is mostly the same lines. The user can say a file is not a version, and that is stored device-locally.

Resolution by file:

| File | Resolution |
|---|---|
| sidecar `data.json` | merged without asking |
| `editor-prefs.json` | the newer file is kept without asking |
| any `.qmd` item file | merged without asking, item by item ([qmd-items.md](qmd-items.md#merge)) |
| project text file with a base | merged three-way, line by line; overlaps kept between conflict markers |
| `space.json`, a Space's or a paper folder's `glossary.json`, `metadata.yaml` | the user keeps mine or keeps the other |
| anything else, or a merge that fails | the user keeps mine, keeps the other or keeps both |

- A `.labshelf-conflict-<UUID>` copy is a divergent version another device already failed to merge cleanly: every device leaves it out of automatic merges and asks the user.
- A merge writes the file only if it did not change meanwhile, reads it back, and only then deletes the copies. Nothing else deletes a copy.
- `merge-bases/` keeps the versions three-way merges start from. An item file's base never takes a copy's text, because a copy may be this device's own version. Without a base an item file merges as a union by id, and any other file goes to the user.
- Shared projects leave copies to the share's mirror ([collaboration.md](collaboration.md#device-local-state)).

## Shared configuration

`$XDG_CONFIG_HOME/labshelf/config.json` (default `~/.config`) is shared by the apps and the bridge. `libraryRoot` is the one store of the library root. The terminal lets an explicit option or environment variable override it; VS Code and the bridge read and write only `libraryRoot`. Writers keep keys they do not own.

## Code listings

"Insert code" copies code from a file into a manuscript as a listing, between two comments that record where it came from, so the copy can later be compared with the file.

```latex
% labshelf:code analysis/fit.py#fit_model @3f2a9c01b7de
\begin{minted}{python}
def fit_model(x, y):
    ...
\end{minted}
% labshelf:code end
```

- The opening comment is a line of its own: `% labshelf:code <path>[#<anchor>] @<hash>` in LaTeX, `// labshelf:code …` in Typst. The closing comment is `% labshelf:code end` (`//` in Typst). An opening comment that does not match, or has no closing comment before the next opening one, is ignored and the listing is not tracked.
- The path is POSIX and relative to the project folder; it may climb out of it with `../`. A space, `#` and `%` in it are written `%20`, `%23` and `%25`.
- The anchor is absent for the whole file, `L<start>-L<end>` for lines (1-based, inclusive), or the dotted name of a function or class (`fit_model`, `Model.fit`). Names are found in Python (`def`, `class`, with their decorators), R (`name <- function`) and Julia (`function`, `macro`, `struct`, `module` and one-line `f(x) = …`); other files link by lines or whole. When a name is defined more than once the anchor is the first definition.
- Between the comments sits one listing: `\begin{minted}{<lexer>}` when the project loads minted, else `\begin{lstlisting}` (with `[language=…]` when listings knows the language), and a raw block of three or more backticks in Typst. The user may change the environment line and its options; only the lines between it and its closing line are the code.
- The hash is the first 12 lowercase hex characters of the SHA-256 of the normalised code: LF line breaks, trailing spaces and blank first and last lines removed, and the indentation every line shares removed.
- A listing is in one of the five states of [manuscript links](qmd-items.md#manuscript-links), comparing the recorded hash with the manuscript's code and the file's current code: `fresh`, `stale`, `diverged`, `both` or `missing` (the file or the name is gone, or the lines are past its end). A file the app cannot read (outside the library folder in the browser) gives no state and no mark.
- A file outside the workspace folders is read only after the user picked it on this machine (Browse… in Insert code, or Insert into Manuscript… from that file); the picks are kept per machine, never in the project. Any other outside path gives no state and no mark, and the file is never read.
- A line anchor follows its code: while the manuscript's copy is unchanged and that exact code is still in the file at other lines, the listing is `stale` with the new lines, and its update rewrites only the opening comment.
- Update rewrites the opening comment and the code between the environment lines, keeping both environment lines, and only for `stale`.
- The writing checklist lists `stale`, `diverged`, `both` and `missing` listings under References, beside the equations from notes.

## Symbol tables

"Insert symbol table" writes the project's glossary symbols into a LaTeX manuscript between two comments, so the block can later be compared with the glossary. Typst gets no block.

```latex
% labshelf:glossary @d8d9260531cf
\begin{tabular}{ll}
Symbol & Meaning \\
\hline
$\eta$ & learning rate \\
$\mathbf{x}$ & input vector \\
\end{tabular}
% labshelf:end glossary
```

- The opening comment is a line of its own: `% labshelf:glossary @<hash>`; the closing comment is `% labshelf:end glossary`. An opening comment without a closing comment before the next opening one is ignored.
- The rows are the project's own entries that are not hidden and have a symbol which occurs, as written (`\eta`, `\mathbf{x}`), in the project's sources outside `%` comments; a symbol ending in a letter does not match a longer command (`\eta` is not found in `\etaup`). Rows follow the symbol's first occurrence in the sources read one after the other.
- The form follows the packages the project loads (`\usepackage` or `\RequirePackage`, options ignored): with `glossaries` or `glossaries-extra`, one `\newglossaryentry{sym:<id>}{type=symbols, name={$<symbol>$}, sort={<order>}, description={…}}` per row, then `\glsaddall[types=symbols]` and `\printglossary[type=symbols]` (the project needs the `symbols` package option); else with `nomencl`, one `\nomenclature{$<symbol>$}{…}` per row and `\printnomenclature`; else a `tabular` with a `Symbol & Meaning` header and a `$<symbol>$ & <definition> \\` row per symbol. `&`, `%` and `#` in a definition are escaped.
- The hash is the first 12 lowercase hex characters of the SHA-256 of the normalised body: the lines between the comments without the environment's `\begin{…}` and `\end{…}` lines (so the column spec is free to change), with every run of whitespace collapsed to one space.
- A block is in one of the states of [manuscript links](qmd-items.md#manuscript-links): `fresh` when its body still has the recorded hash and matches the glossary; `stale` when the body is untouched but the glossary changed; `diverged` when the body was edited by hand and the glossary is unchanged; `both` when edited and changed; `missing` when the project has no glossary to compare with.
- Update rewrites the whole block, comments included, and only for `stale`. `diverged` and `both` show the difference and change only on the user's explicit choice.

## Linked outputs

A manuscript links some of the files a separate code repository writes (a figure, a table or a few numbers) as copies inside the project, each knowing which file it came from. Detecting that the code changed since the output was made is not part of it.

### `.labshelf/outputs.json`

Shared with the project ([collaboration.md](collaboration.md#docs)), owned by LabShelf, written as canonical JSON (two spaces, a final newline).

```json
{
  "version": 1,
  "sources": { "experiments": { "run": "python run_all.py", "remote": "https://github.com/ana/experiments.git" } },
  "links": [
    { "id": "o-3f2a9c01", "source": "experiments", "path": "results/fig3.pdf", "kind": "file",
      "copy": "outputs/experiments/results/fig3.pdf", "hash": "9b1c0e44a7d2", "updated": "2026-11-11T10:00:00.000Z", "by": "Ana" }
  ]
}
```

- `sources` is keyed by name, `^[A-Za-z][A-Za-z0-9_-]{0,39}$`, in name order. `run` is the suggested command, run in the source's folder; `remote` is the git remote of the repository the source was first linked from. Both are optional. A source is one code repository; the folder itself is never stored here (see [per device](#per-device)).
- A link has `id`, `source`, `path`, `kind`, `copy`, `hash`, `updated` and optionally `by`, `decimals` (table, an integer 0 to 12) and `keys` (values, required for it), in that order.
- `id` is `o-` and 8 lowercase hex characters, unique in the file and never reused. `path` is POSIX, relative to the source's folder, without `..` or a leading `/`. `by` is the display name of who last wrote the copy, `updated` the ISO time of that write.
- `kind` is `file` (any file, copied byte for byte), `table` (a CSV, TSV or JSON file rendered to a table) or `values` (a JSON file reduced to the listed dotted `keys`, leaf values only).
- `hash` is the first 12 lowercase hex characters of the SHA-256 of the copy's bytes as LabShelf last wrote them.
- Readers never fail. An entry that does not parse, a duplicate id or an invalid source name is skipped with a `WARN` and kept as it was when the file is rewritten; keys this version does not know, on an entry or at the top level, are kept too. Links stay in file order, the unreadable ones after them.
- A file whose top level is not a JSON object is never rewritten: the editor shows an error and links nothing. A file of another `version` is read-only the same way. An absent file reads as empty.

### Copies

- A copy is an ordinary project file at `outputs/<source>/<path>`, shared as a blob like any other. A table's extension becomes `.tex` in a LaTeX project and `.typ` in a Typst one. When another link already has that path, `-2`, `-3` goes before the extension. A link's copy is unique among links.
- `file`: the source's bytes unchanged.
- `table`: CSV (RFC 4180 quoting; the delimiter is a tab when the first line has one, else `;` when it has more `;` than `,`, else `,`), TSV, or JSON as an array of objects (the header is the first object's keys, later keys appended), an array of arrays (the first row is the header) or `{columns, rows}`. Cells that are finite numbers, or text that is a decimal number (scientific notation included), are numbers. With `decimals`, a fraction is rounded to that many places, a number written in scientific notation keeps it with that many places in the mantissa, a whole number stays as written, and a negative that rounds to zero loses its sign; without `decimals`, cells are kept as written. At most 2000 rows and 64 columns; a larger table is refused with a message. LaTeX copies start with `% Generated by LabShelf from <source>:<path>. Edits are overwritten.` and hold a booktabs `tabular` (`l` for text columns, `r` for numeric ones, `\toprule`, `\midrule`, `\bottomrule`) with LaTeX special characters escaped. Typst copies start with `// Generated …` and hold a `#table` with `table.header` and escaped content.
- `values`: JSON holding only the listed keys, nested again (`{"test": {"acc": 0.93, "f1": 0.9}}`), so `keys: ["test.acc", "test.f1"]` keeps those two leaves.

### References

A link is recognised by a reference to its copy in the manuscript; no marker comment is written. A path may be relative to the project folder or to the manuscript's folder, and a Typst path may start with `/` for the project folder.

- LaTeX: `\includegraphics[…]{outputs/…}`; `\input{…}` and `\include{…}`. In these three the extension may be omitted. `\lsvalue{<key>}` names a values link by its key (see [Values](#values)).
- Typst: `image("…")`, `read("…")`, `json("…")` and `include "…"` (with or without `#`), with the exact path; a chain after `json("…")` (`.test.acc`) names the kept value.

A reference is the range of the path or key, so the editor marks just that.

### Inserts

Link output… inserts on lines of its own at the cursor, except values, which go inline. Like every block insert (Insert from Note, Insert Code, Insert into Manuscript…, Insert Image, Insert Table), a cursor inside a verbatim/listing/minted/comment environment, a `%` comment, math or the LaTeX preamble (in Typst: a function's arguments such as a table cell, raw text, a comment or math) puts the block just after what holds it, with a message (`deriveBlockOffset`, `writing/selectionPopup/gaps.ts`):

- A figure file (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.svg`, `.pdf`, `.eps`): in LaTeX a `figure[htbp]` with `\centering`, `\includegraphics[width=\linewidth]{<copy>}`, an empty `\caption{}` and `\label{fig:<stem>}`; in Typst `#figure(image("<copy>", width: 100%), caption: [])`.
- A table, or any other file, in LaTeX: `\input{<copy without .tex>}`; the editor adds `\usepackage{booktabs}` (and `graphicx` for an `\includegraphics` figure) to the file's preamble when it lacks it, or names it when the file has no preamble of its own. In Typst: `#include "<copy>"` for a `.typ` copy, `#raw(read("<copy>"))` for another file.
- Values: in LaTeX one `\lsvalue{<key>}` per picked key, joined by spaces; in Typst `#json("<copy>").<key>` for each.
- A Typst manuscript in a subfolder names the copy from the project root (`/outputs/…`), since Typst resolves a path from the file's folder.

### States

Each link has a state, computed from the copy and, when the source is linked on this computer, from the source file: the copy derived from the file now is compared with the recorded `hash`.

- `unlinked`: the source has no folder on this computer. The preview from the copy still works. When reading the source fails (a missing Helper, an unreadable file) the state is also `unlinked`, with the reason as a sentence.
- `fresh`: the derived copy matches the recorded hash.
- `stale`: it differs; Update writes it.
- `missing`: the source file, or a kept key, is not there: "not generated yet — Run".
- Independently, the copy may be missing from the project: there is nothing to preview, the state reads `stale`, and Update or Run writes it. In a collaborator's project the copy arrives with the sync.

### Run, Update and Link to code

- Update copies the source file again: it writes the copy and the link's `hash`, `updated` and `by`. It does not run anything, and needs the source linked here.
- Run runs the source's command in its folder: this device's command when it has one, else the source's `run`. With neither it says "No command for <source>. Set one in Link to code." A command from the shared file runs only after the user confirmed that exact text on this computer ([per device](#per-device)); declining runs nothing. On exit code 0 every link of that source that is `stale`, or whose copy is missing while the source file exists, is updated; any other exit code is an error with the last lines of the output. Run can be cancelled. The links of other sources are untouched.
- Link to code is what a collaborator sees where a linked person sees Run. They pick their own clone of the repository; from then on every output of that source works for them, because linking is per source, not per output. A new source records its folder's git remote; when a collaborator's folder has another remote (compared without `.git`, scheme, user and case of the host) the editor asks before linking anyway, and declining unlinks it. A folder without a remote is not compared.

### Values

`\lsvalue` reads a linked value by the key `<source>.<path without extension, "/" as ".">.<dotted key>`, for example `experiments.results.metrics.test.acc`. The generated `labshelf-values.tex` ([generated files](#generated-files)) defines it for every leaf of every `values` link's copy, besides the `values:` files of the project.

### Per device

The folder of a source on this computer, a command of this computer's own and the commands the user confirmed here are never in the project and never synced.

- Per project and source: `{folder, command?}`, `folder` absolute, `command` this device's override of the source's `run`.
- VS Code keeps it in `globalState` under `labshelf.writing.outputSources`, keyed `<project id>\u0000<source>`. Confirmations use the figure commands' store in `workspaceState`, keyed by the source folder.
- The browser keeps it in `storage.local` (never the synced storage) under `labshelf.outputSources`, with the same key and `confirmed` (the commands confirmed for this folder). Changes are made one at a time under a Web Lock, and a new folder clears `confirmed`. The browser reads, lists and runs the folder through [LabShelf Helper](helper.md#messages); without it, `status` and previews from copies still work and Link to code says it needs LabShelf Helper.
- A command runs only after the user confirmed that exact text for that folder on this computer: the dialog shows the command and the folder. A command the user typed on this computer counts as confirmed. A command that arrives in `sources` never runs unconfirmed.
