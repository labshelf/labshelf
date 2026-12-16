# Contract: qmd item files

Read when you change how LabShelf reads or writes a `.qmd` file of notes, comments or discussion messages.

Every place a user writes outside LaTeX or Typst is a `.qmd` item file: one file per case (all notes of a paper, one discussion thread), holding one item per note, comment or message. The files sit in libraries, projects and Spaces that sync tools and other people's apps change, and users open them in Quarto or any text editor, so the format cannot change without breaking files already on disk. Every app reads and writes it the same way.

## Format

An item file is UTF-8 text in "LabShelf Markdown", a subset of [Quarto Markdown](https://quarto.org/docs/authoring/markdown-basics.html). The editor shows paragraphs with emphasis, strong and inline code, ATX headings, bullet, ordered and task lists, inline and display math (`$$…$$ {#eq-<label>}`), code cells (`#|` options kept verbatim), cell results ([Outputs](#outputs)), images, paper links (`[text](labshelf:…)`, [links.md](links.md#grammar)) , citations (`[@key]`) and equation references (`@eq-<label>`).

- Display equations with an `{#eq-…}` label are numbered 1, 2, … in document order within one item; unlabelled ones get no number. The number shows as "(n)" at the right of the equation.
- An equation reference is `@eq-` at the start of the text or after a non-word character, with label characters `[A-Za-z0-9_:-]`; a trailing `:` or `-` (and any `.`) is text, so `email@eq-x.com` and `@eq-a.` keep their text. It shows as "(n)", or as `@eq-<label>` in the error colour when no equation of the item has the label; clicking it selects the equation. `[@eq-…]` is a citation.

- A pipe table (header row, separator row of `---`, `:---`, `:---:` or `---:`, outer pipes optional, one row per line up to a blank line) is a table: rendered with its header and column alignment, each cell editable as inline text. A `|` after a backslash or inside inline code or math does not split cells. An untouched table is written back byte for byte; once edited it is rewritten with padded, aligned pipes and its alignment row, escaping `|` as `\|` in text only. A table that does not read cleanly (no separator, a separator cell other than dashes and colons, a row with more cells than the header or without a pipe, a caption line) stays raw.
- A box is a fenced div whose opener names a Quarto callout (`.callout-note`, `.callout-tip`, `.callout-important`, `.callout-warning`, `.callout-caution`), a theorem-like block by its id prefix (`#thm-`, `#lem-`, `#cor-`, `#prp-`, `#def-`, `#exm-`), a proof (`.proof`), a row of columns (`.columns`) or one column (`.column`). It is shown as a box around its blocks, which are edited in place; its opener and closing fence are kept byte for byte, and theorem-like blocks are numbered per kind through the whole note. A box holding a code cell or an output stays raw, so cells stay at the top level of the item. New boxes are written as Quarto writes them: `::: {.callout-note}`, `::: {#thm-<id>}`, `::: {.proof}`, `:::: {.columns}` around two `::: {.column width="50%"}`.
- Any other Markdown (block quotes, other divs, raw HTML, front matter) is kept as a raw block: shown as source, written back unchanged, never dropped.
- A file read and written back without an edit is byte-identical: line endings, a missing final newline and a leading byte order mark included. Any other edit changes only the bytes of what it edits. A block or inline syntax that would not write back to its exact bytes stays raw or literal text.
- A code fence follows Pandoc: three or more `` ` `` or `~`, and it counts only when a closing fence of the same character, at least as long, follows it. An unclosed fence is ordinary text.

## Items

An item is a top-level fenced div whose opening line carries the class `labshelf-item` and an id:

```
::: {#n-01JB2Q8Z5K7M3V9X4C6T8R2W0Y .labshelf-item anchor="p10 box 0.12 0.4 0.3 0.1" author="Ana" created="2026-10-22T09:12:00.000Z"}
The bound is tight when $\epsilon \to 0$.
:::
```

- The body is every byte between the opening and closing lines. The closing line is the first line of only colons at the same nesting depth; lines inside code fences do not count.
- Attributes: `anchor`, `author`, `created`, and on a paper's text box an optional `color` (`yellow`, `green`, `blue`, `red` or `pink`, the highlight colours; any other value reads as no colour). Any other class or attribute is kept, in order, when LabShelf rewrites the item.
- A body LabShelf writes never changes how the rest of the file reads: every div and fence it opens, it closes. LabShelf reads the file again before writing and rejects an edit after which any other part reads differently.
- Anything that is not an item (front matter, text between items, a div without `labshelf-item` or an id) is loose text, kept byte for byte in place.
- The notes view shows every loose text that is not blank (front matter, headings, prose, plain ```` ```{python} ```` chunks) in its own editable card, in file order with the items, whether or not the file has items: a plain Quarto file opens with its content, never as an empty note. The `n`-th loose text of the file (0-based, blank ones counted) is keyed `loose-<n>`; an edit of it is saved as the item body of that key (`setItemBody` / `noteItemBodyEdit` set that loose text when no item has the id), and rewrites only that loose text's bytes: its blank lines before and after stay as they were, it keeps whether it ended its last line, and an edit that would change how the rest of the file reads is rejected. Opening, flushing or closing the view without an edit writes nothing. The note's own view state (Advanced, Tools) stays saved under the first item's key; a loose text keeps view state only in a file without items.
- An opening line whose div is never closed is loose text, and reading goes on: the items after it are still items. This differs from Pandoc, which closes the div at the end of the file, on purpose. One broken item never hides the rest.
- Ids are unique in a file, but a hand edit may repeat one. Every item with the repeated id is still shown and kept.

## Ids

An item id is `n-` plus a [ULID](https://github.com/ulid/spec). Any device creates ids without coordination, and they sort by creation time. An id is never reused and never changes, also when the item moves or its anchor changes. LabShelf reads any non-empty id, so hand-written ids work; it creates only this form.

## Anchors

`anchor` says what an item is attached to: nothing, a highlight of the paper (`hl:<annotation id>` in the paper's `data.json`, [library-format.md](library-format.md#sidecar-datajson)), a text box on a PDF page (`p<page> box <x> <y> <w> <h>`, fractions of the page from the top-left, like highlights) a note pin on a PDF page (`p<page> point <x> <y>`, positive integer page and coordinates from 0 to 1, at most four decimal places, independent of any highlight), or a passage of a project text file (`quote:<base64url>` of the JSON `{quote, prefix, suffix}`, the rules of a comment anchor in [library-format.md](library-format.md#project-folder-labshelf)). A quote is never empty, except in the anchor of an item with `suggestion="delete"` ([Comments](#comments)).

A fifth form points at lines of a text file of a pinned source (a file of a repo snapshot, the text of a web page, a transcript): `code <path>#L<start>-L<end> <hash> [sym=<symbol>]`, for example `code src/My%20File.lean#L10-L14 3f2a9c01b7de sym=Foo.bar`. A list of notes shows it as its path and lines: `src/My File.lean, lines 10-14`.

- The path is relative to the source's root, `/`-separated, and never leaves it (no `..`, no absolute path, no backslash). Lines are 1-based and inclusive. A line ends at LF, CRLF or CR, and the ending of the last line opens no further line.
- In the path and the symbol, white space, invisible and control characters, `%`, `#`, `"`, `\`, `{` and `}` are percent-encoded as UTF-8; every other character stands for itself.
- The hash is the first 12 lowercase hex characters of the SHA-256 of the lines joined by LF, without the last line's ending. Nothing else is normalised.
- `sym` is the innermost declaration or heading around the lines, by its full name; absent when there is none or the language is not known.
- The quoted text and its surroundings are not in the attribute. They are read from the file at the pinned version, and only when its lines have the recorded hash; otherwise the quote is unknown and no state is given.
- Against another version the anchor is `exact` (same path, lines and text, and the same passage by the rule below), `moved` (the same text elsewhere, or not proved to be the same passage), `changed` (other text, at its symbol or where similar text stands) or `lost`. Its own file is searched first, or the file it was renamed to when its path is gone, for the same text and then for its symbol; the version's other files follow, those with the same extension first, for the same text and then for the same full symbol name. When the path is gone and no file holds its whole content, the only new file of the same name that shares at least half of its lines with it, indentation apart, is the one it was renamed to. Outside Lean, whose names are global, a symbol in another file counts only with similar text. A path that still exists is never read as renamed.
- The same lines are `exact` when the whole file is unchanged or when the text occurs once in the file. When it occurs several times, or the old file held it several times, they are `exact` only when the text before and the text after both agree, at least by half each and clearly more than at any other place.
- The own file comes first also when the lines were edited. It answers `changed` before any other file is read when the anchor's symbol stands there, or when lines there hold the anchored line or share at least 60% of its words and signs, with at least half of the old text around it still near. Only a whole declaration whose symbol is gone is still looked for in the other files, because what resembles it may be another declaration.
- Text that is not distinctive (below) and stands only in another file is never `moved`, however many files hold it: the places are given as candidates and the user chooses, unless the whole file was renamed there.
- The lines of a `changed` declaration start at the same kind of line as the anchored ones: a doc comment or an attribute above it is left out when the anchor started below its own, or had none.
- A `moved` is certain only when the place is the only one (in another file, only after every file was read) and one of these holds: the whole file was renamed unchanged; all the text around it, up to 200 characters on each side and at least 20 that are not white space, is the same; or the text is distinctive, meaning two lines or more with at least 20 characters that are not white space, or a whole declaration with its symbol (a heading is none). A text the old version already held several times in the anchor's file is not distinctive, and one that the other file already held is never certain.
- Every other answer has a confidence below 1, says why, and never rewrites the anchor by itself. Several places that the text around them does not tell apart, such as a theorem and its copy directly above it, are given as candidates, with no place chosen.
- The search of the other files stops after 2000 files or 50 million characters. Every answer but `exact` says whether it rests on the anchor's own files, on all files or on some of them, and only a `lost` over all files means that the text is nowhere in that version.
- A note brought from another version of a source keeps its body, author and date, has an id of its own and an anchor made on the new text, and records its origin in the attribute `copied-from="<full commit> <note id>"`. The note of the old version is not changed.
- A citation matches the anchor only when it equals the anchored lines in full, line endings apart.

An anchor in no known form, or one that breaks its rules, is kept verbatim and the item is shown as not attached.

## Comments

A project's comment threads, review comments and suggestions are the items of `.labshelf/comments.qmd`, one item per comment:

```
::: {#t1 .labshelf-item anchor="quote:…" file="main.tex" resolved="true" author="Ana" created="2026-10-16T09:12:00.000Z"}
Which baseline?
:::

::: {#c2 .labshelf-item thread="t1" author="Bo" created="2026-10-17T10:00:00.000Z"}
The one in Table 2.
:::
```

- The first comment of a thread carries the thread: its id is the thread's id, `anchor` is the thread's quote anchor ([Anchors](#anchors)), `file` the POSIX path of the text file relative to the project folder, `resolved="true"` only when the thread is resolved, and `start`/`end` (base64 Yjs relative positions) only in a shared project ([collaboration.md](collaboration.md#comments)).
- The first item has `comment="<comment id>"` only when the first comment's id differs from the thread id; without it the thread id is the comment id.
- A reply is an item with `thread="<thread id>"` and no anchor.
- `author` and `created` are the comment's; the body is the comment's text in LabShelf Markdown, the item body without its last line ending.
- Thread order is the order of their first items; reply order is file order. Items merge per id ([Merge](#merge)), so two replies written offline both survive.
- Existing thread and comment ids are kept as written; new ones are created as in [Ids](#ids).
- Git conflict markers (`<<<<<<<`, `=======`, `>>>>>>>` lines) outside items make the file unreadable, and LabShelf never overwrites it. Any other text reads; an item that is not a valid comment, unknown attributes and text outside items are kept on a rewrite.

A pending suggestion is an item with a `suggestion` attribute:

```
::: {#s1 .labshelf-item suggestion="delete" file="main.tex" anchor="quote:…" group="g1" author="Bo" created="2026-10-18T08:00:00.000Z"}
a strong
:::

::: {#s2 .labshelf-item suggestion="insert" file="main.tex" anchor="quote:…" group="g1" author="Bo" created="2026-10-18T08:00:00.000Z"}
:::
```

- The proposal is applied: the file on disk holds the suggested text, and the PDF compiles it. Inserted text stays in the file; deleted text is removed from the file and kept only in the suggestion.
- `suggestion` is `insert` or `delete`; `file` is the POSIX path of the text file relative to the project folder; `anchor` is a quote anchor ([Anchors](#anchors)), with `start`/`end` only in a shared project, as for a thread. An insert's anchor quotes the inserted text and its body is empty. A delete's anchor has an empty quote with its prefix and suffix marking the position, and its body is the deleted text, non-empty, the item body without its last line ending.
- `group` is present only on a replacement: a delete and an insert sharing a `group` are accepted or rejected together. `author` and `created` (ISO time) are the suggestion's.
- A suggestion is re-found like a thread: by its live positions in a shared project, else by its quote with context, else it is listed as detached.
- Accepting a suggestion removes its item and leaves the file as it is. Rejecting an insert removes its range from the file; rejecting a delete inserts its text back at its position; then the item is removed. Nothing keeps an accepted or rejected suggestion: the file's history is the record.
- Suggestion items are written after all threads, sorted by `created` then id. Threads and other items keep their bytes, and items merge per id ([Merge](#merge)).

## Project notes

A project's notes are the `.qmd` files in its `notes/` folder, one file per note: `notes/<slug>.qmd`. The files are listed by name; a note's title is the first `# ` heading of its first item, else the file name without `.qmd`.

- The slug is the title as lowercase ASCII words (accents removed) joined by `-`, or `note` when the title has no words. A taken slug gets `-2`, `-3`, … The first item of a new note has the body `# <title>`.
- A task-list line (`- [ ] text` or `- [x] text`, also `*` and `+` bullets, indented lists included) inside an item body is a task of the project's Checklist ([library-format.md](library-format.md#project-folder-labshelf)). Lines in code fences, in output blocks and outside items are not tasks. A task is identified by its file, item id and line.
- Ticking a task in the Checklist edits only the box character of that line, through the item's body ([Items](#items)). When the note does not hold that task, with that text and state, on that line, nothing is written and the toggle reports `changed`.
- "Send to…" appends one item to a note, with the id of the sent item. The body by payload, blocks separated by one blank line:
  - quote: the selection as a block quote, then `[<key>, p. <page>](labshelf:…)` ([links.md](links.md#grammar)).
  - equation: `$$` … `$$` around the LaTeX, then the same paper link.
  - figure: `![](assets/<item id>.png)`, then the same paper link. The PNG is written first, in `assets/` next to the note, and the item only after that write succeeded.
  - item: the body of the source item, then `[Source](<source path>#<item id>)`.
- The recent "Send to…" targets (at most 8, most recent first) are per device, in the app's own storage. They are never in the library or the project.

### Paper objects

"From paper…" inserts a numbered equation, figure or table of a library paper into a note. The objects are found in the PDF text, as the reader's float previews find them: a caption line `Figure <n>` or `Table <n>`, or a display line ending in `(<n>)` at the right edge of the text block that starts a quarter of the text block in or reads as a formula (a relation sign, no prose words); the first object of a kind and label wins, and only the first 150 pages are read. An equation's box covers its own display only: the numbered line and the lines chained to it less than one line height apart (fractions, multi-line rows), not the prose or displays around it. The inserted blocks, separated by one blank line:

- equation: `$$` … `$$ {#eq-<label>}`, where the label is the cite key as lowercase ASCII words joined by `-` (`paper` without one), `-`, and the printed number with characters outside `[A-Za-z0-9_]` as `-` (`eq-vaswani2017-3`, `eq-paper-2-1`). A label the note already uses gets `-2`, `-3`, …
- figure, or an equation or table read as an image: `![<cite key>, Figure 2](assets/<name>.png)`; the PNG of the object's region is written beside the note first, black on white.
- table: a pipe table, header row first, no caption line, `|` escaped as `\|` outside math and code.
- last, the paper link: `[<cite key>, Eq. (3), p. 4](labshelf:<cite key>#p4:<x>,<y>,<w>,<h>)` (`Figure 2`, `Table 1`), with the object's box ([links.md](links.md#grammar)). A paper without a cite key gets the plain text `<title>, Figure 2, p. 5`.

Sources, first success wins: equation: arXiv source, pix2tex, AI vision, image. The arXiv source is asked for the equation's printed number and takes it when exactly one source equation carries it and the box text prints it or resembles that equation; a `(n)` after `Eq.`, `Eqs.`, `Equation` or a list word is a citation, not a display number. A box over several displays inserts them all in one `gathered`. Table: the arXiv source's `tabular` (the Nth captioned `table` environment for "Table N"), the PDF text inside the table's region, AI vision (kept only when it reads as a pipe table of at least 2 columns), image. Figure: image. "As image" skips to the image. A source that fails is logged and the next one runs.

Across a message boundary the port is one pair, `paperObjects.request` (`requestId`, `call`: `papers`, `list`, `preview` or `insert` with the port's arguments) and `paperObjects.reply` (`value`, or `error`, the rejection's message as is), with PNG and asset bytes as base64 (`paperObjects/protocol.ts`). The reader wraps it as the `paperObjects` command and announces the port with init's `hasPaperObjects`; Spaces as `space.paperObjects` and the `space` state's `hasPaperObjects`. A host without the port answers `From paper is not available here.`

### Source notes

The notes written on one LaTeX or Typst source of a project live in one file, `notes/<source path>.qmd`, the source path kept with its folders and its extension: the notes of `chapters/intro.tex` are in `notes/chapters/intro.tex.qmd`. A file under `notes/` whose name without `.qmd` ends in `.tex` or `.typ` is the note file of that source; any other is a note of its own. A source note file is a project note like any other (its tasks are Checklist tasks), and its items are notes without anchor. The file is created by the first note written on the source. The source editor's Notes panel lists these files' items together with the open threads of `.labshelf/comments.qmd` ([Comments](#comments)), each thread's first item under its `file`; editing one rewrites that item's body, and deleting one removes its replies, then the item.

## Project chat

A project's chat is the item file `.labshelf/chat.qmd` of the project folder, one item per message, oldest first. It exists only once a member sends; LabShelf creates `.labshelf/` and the file then.

- A message item carries `author` and `created`, and `edited` (an ISO time) once its author edited it. The body is the message text.
- Any member with write access appends messages. Only the author edits or removes a message; a change by anyone else is refused and writes nothing.
- Each change re-reads the file and writes it whole, one change at a time per project. Two members' concurrent messages merge item by item ([Merge](#merge)).
- The unread count is device-local: the time the user last opened the chat, per project, in the app's own storage. Messages by others created after it are unread.

## Outputs

A code cell's result follows the cell inside the same item, as a fenced div with the class `labshelf-output` and the attributes `cell`, `source`, `engine` and `ran`, plus `params` when the cell has [parameters](#cell-parameters). `engine` is the cell's language ([Cell languages](#cell-languages)). `ran` is absent when the time is not known, as for an output imported from Jupyter. Results travel inside the file, so a reader sees them without running anything.

- `cell` is the cell's `#| label:`. A cell with a result has a label.
- `source` is the first 12 hex characters of the SHA-256 of the cell's code with the `#|` lines removed, lines joined with `\n` and trailing line endings removed. Every device must compute it the same way, and line endings must never make a result out of date.
- `params` lists the parameter values the result was made with: `name=value` pairs sorted by name and joined by `;`, numbers in shortest round-trip form, strings JSON-quoted, booleans `true` or `false` (`params="beta=0.9;label=\"a\";log=true"`).
- A result whose `source` differs from its cell's current code, or whose `params` differ from the values of its cell's param lines, is shown as out of date. A result and a cell that both lack parameters compare by `source` alone. A result whose cell is gone, or that lacks `cell` or `source`, is shown as text.
- A result that would close its block early is rejected, not written.
- A failed run (an error or a timeout) writes what the cell printed before the error (as [parts](#output-parts)), then its error text in a plain fenced code block (`timed out after N s` for a timeout), and adds `status="error"` as the opener's last attribute; a successful result has no `status`. A stopped run (Stop) that printed something is written the same way with the last line `stopped after N s`; one that printed nothing, or one whose language is not installed, writes nothing. Hosts draw an output with `status="error"` in the error style.
- Printed text is stored as a terminal shows it: colour codes, control characters and NUL bytes are dropped, and a line rewritten with `\r` keeps what it ends as. A line longer than 5000 characters is cut with `… (N more characters)`, and printed text past 2000 lines or 200000 characters keeps its head and tail around one `… N lines not shown …` line.
- Warnings and run time are not stored in the output block: a run with warnings writes the same block as one without, and the warnings and the run time show only for runs made in the open view (a reopened note shows the stored result and its `ran` time only).
- A run writes its block on the line after the cell's closing fence, and a rerun replaces the cell's block in place. A cell without a label gets `#| label: cell-<n>` on its first run, with `n` its 1-based position among the item's cells or, when another cell has that name, the next free number (`assignCellNames`), so a cell inserted above `cell-1` never writes into it. The item's cells are its closed code fences outside any div (outputs, figures, callouts), raw blocks of another format excluded. A rerun replaces the output block right under the cell first, then any other block naming its label; it never adds a second one.

An output may contain one Markdown image with an embedded PNG (`![Python plot](data:image/png;base64,…)`); a newly written image's alt is `<Language> plot` (`Python plot`, `R plot`, `Mathematica plot`) and a stored alt is read as written. Images come from Python, R and Mathematica cells. It is a stored figure, shown directly by each host; rerunning a cell replaces its output as usual. Other image formats and remote URLs are not plot results. A returned Matplotlib figure, a plotting command, or the last open figure when the cell returns no value is captured as PNG. Explicitly returned PNG data URLs are accepted too. Matplotlib is required by cells that import it. A figure is written at most 2000 pixels on its longer side (Python lowers the dpi of a larger figure). R draws each figure at the cell's `#| fig-width:` and `#| fig-height:` (inches, 6.4 by 4.8 by default) and keeps every page a cell draws, the earlier ones before the last. Mathematica draws a graphic without its own `ImageSize` at most 360 by 260 points in the light appearance on a transparent ground, and a list of graphics as one row of them.

#### Output parts

A run that made more than plain stdout text and a text value writes its parts in order, one blank line between them, then its value (or its error):

- stdout text in a plain fence ```` ``` ````; stderr text in a ```` ```{.stderr} ```` fence, which hosts show in the error colour and Pandoc shows as a code block of class `stderr`;
- each figure other than the value as a PNG line, followed by its plot fence when it has a spec;
- a table (`knitr::kable`, an htmlwidget table's data, a Markdown table a cell displays, a Mathematica `Dataset`) as a Markdown pipe table, unfenced, which hosts draw as a table;
- display math a cell displays (IPython `display(Math(…))`, a SymPy value passed to `display`) as `$$ … $$`;
- a fence is one backtick longer than the longest backtick run inside its text, so printed backticks never close it.

A result whose only parts are stdout text keeps the old form: the printed text and a text value in one fence. Each part is read on its own: a host shows the text parts as text, the images and plots as figures, in file order. Python sends every open figure of the cell: the returned figure, or else the last open one, is the value and the others come before it as parts; open figures beside a value that is not a figure come before that value.

A plot output may also carry its data as a `labshelf-plot` spec, so a host can draw it as an interactive 2D or 3D plot:

````markdown
![Python plot](data:image/png;base64,…)

```{=labshelf-plot}
{"v":1,"dim":2,"axes":{"x":{},"y":{}},"traces":[{"type":"line","x":[0,1],"y":[0,1]}]}
```
````

- The PNG line comes first, then one blank line, the line ```` ```{=labshelf-plot} ````, the spec JSON on one line, and a closing ```` ``` ```` line. An output without a PNG holds the fence alone. LabShelf writes `\n` inside the content and converts it to the file's line ending; readers accept `\n` or `\r\n`, surrounding whitespace and extra blank lines between the parts. Content holding anything else (a second image, text, another fence) is not a plot.
- Pandoc and Quarto ignore the raw `labshelf-plot` format and show the PNG. A host without the plot renderer, or one that reads a missing or invalid spec, shows the PNG too.
- A spec is version `v: 1`. Numbers are rounded to 4 significant digits, a line or points trace keeps at most 2000 points (decimated beyond that), and a whole spec holds at most 20000 triangles (a mesh counts its faces, a surface 2 per grid cell). A spec whose JSON exceeds 256 KB (262144 UTF-8 bytes) is dropped and the output keeps the PNG alone.

### Cell parameters

A cell declares parameters among its leading `#|` lines, one line each, with the same syntax in every language:

- `#| param: <name> = slider(<min>, <max>, <value>[, step = <s>][, log])`
- `#| param: <name> = select(<a>, <b>, …; <value>)`, choices being numbers or double-quoted strings with `\"` escapes
- `#| param: <name> = checkbox(<true|false>)`

Spaces around tokens are free. A name matches `^[A-Za-z][A-Za-z0-9_]*$`, and a cell has at most 8 parameters; a malformed line, a bad name or a ninth parameter is kept as text and draws nothing. A slider value outside `[min, max]` is clamped when read, not rewritten. The value is the last argument and is the only part LabShelf rewrites: every other byte of the line, its line ending included, stays as written. Like every `#|` line, param lines do not count towards `source`.

- Values reach the driver as data, never as code: the request carries `params: {name: value}`. Python sets them in the note's scope, R assigns them in the global environment, Mathematica sets `Global`<name>` from the parsed JSON value. Each driver checks the names again and rejects its own reserved names; the note's other variables stay.
- Moving a control runs a preview at once, with at most one in flight per cell: the latest value wins and nothing is cancelled. A preview whose figure has a spec answers the spec alone, and the shown figure updates in place. The cell draws its params as a strip of native controls (a range, a select or a checkbox, labelled by name, with the value beside it), also while the code is folded. A preview's result is shown under the cell, in place of the stored output, or as a temporary output after a cell that has none, until the release run ends; it is never written. An output whose `params` differ from the cell's param lines is marked out of date with the caption "the parameters changed". Releasing the control writes the new value into its param line and runs the cell once more as a normal run, which writes the output with its `params`. A normal run sends the cell's pending edit to the host before the run starts, so the stored output is not overwritten by a later save of an older body. Previews time out after 20 s.
- Mathematica: when a cell's last value is `Manipulate[body, specs…]`, the driver evaluates `body` with the request's params, or each control's initial value, returns that frame, and adds `controls: [{name, kind, min?, max?, step?, choices?, value}]`. A cell without param lines draws those controls; the first release writes them as `#| param:` lines, and from then on the lines win. `Animate` and `Dynamic` stay errors.

### Cell languages

Cell languages are `python`, `mathematica` and `r`, written as the fence ```` ```{python} ````, ```` ```{mathematica} ```` and ```` ```{r} ````, the same syntax as Quarto and Pandoc. A fence with any other language is kept as text, has no Run action and is left out of every run. Pandoc's code to show (```` ```{.python} ````) is text too, and stays open and highlighted. A raw block of another format (```` ```{=latex} ````, ```` ```{=labshelf-svg} ````, ```` ```{=html} ````) is never a cell: it has no Run action, gets no label and no output, is not counted among the cells, and an output block that follows it is shown as text. A ```` ```{=latex} ```` block holding a `tabular` (`tabular*`, `tabularx`, `array`, optionally in a `table` with a `\caption`) is shown as a rendered table until its source is opened; the file is unchanged, and LaTeX the editor cannot read stays source.

- The Node cell runner runs each cell through a driver file shipped with core next to the runner (`@labshelf/core/qmd/compute/node/`): `cellDriver.py` in the Python interpreter (setting, `python3`/`python` on PATH, then managed Python), `cellDriver.wl` in the `WolframKernel` found beside `wolframscript` (`-noprompt -script`, because `wolframscript -file` waits for stdin EOF), `cellDriver.R` in `Rscript --vanilla`. One driver process per note and language keeps variables between that note's cells; languages never share variables.
- Driver protocol: the runner writes one JSON request per stdin line, `{id, code, options?, params?, preview?}`. `code` is the cell's code alone, so parse errors and tracebacks keep its line numbers; `options` is the cell's `#|` option lines, read from the note body by the cell's label, and the R driver takes the figure size from its `fig-width` and `fig-height`. The driver answers with one JSON line on stdout that starts with the sentinel `\u0001LABSHELF\u0001` and carries `{id, latex?|text?|error?, plot?, controls?, outputs?}`; `outputs` lists the parts before the value in order, `{kind: "stream", name: "stdout"|"stderr", text}` or `{kind: "image", src, plot?}` (a PNG data URL), and reaches hosts as `CellResult.outputs`. With `preview: true`, a figure that yields a labshelf-plot spec answers the spec alone, without the PNG. Anything else on stdout or stderr is the cell's printed output, so prints never desync results; it comes before the driver's parts as stdout, and next to a PNG, math or plot value it becomes a stdout part rather than joining the value. The Python driver captures stdout and stderr itself as parts, and its error text is the traceback from the cell's first frame on (cell lines shown, driver frames never). A launch can ask for a ready handshake: the driver then writes one sentinel line `{ready: true}` after start-up, and output before it goes to the log instead of a cell (the Mathematica launch uses it, so kernel start-up banners never reach a cell).
- Mathematica values: a value in a textual form (`TeXForm`, `InputForm`, `FullForm`, `CForm`, …) is its text, not typeset again; a value of more than 2000 leaves is text too (its size, such as `5000-element list` or `300×300 matrix`, on the first line, then its `InputForm`, a matrix one row per line, cut to 20000 characters), since typesetting it would take minutes; other values are TeX. Code that does not parse answers `Syntax error on line L, column C`, or `Syntax error: incomplete expression on line L`, without running. A plot's spec gives each curve its colour, joins the pieces of one curve (split at a pole) into one trace, and names the traces by the plot's legend labels when there is one label per colour.
- A response line can be large (a PNG data URL), so the runner never caps line length. Drivers read UTF-8, accept CRLF line endings and exit on stdin EOF, so a dead parent never leaves a driver running.
- Cancel and timeout kill that language's process for that note, killing its process group. The next run starts a fresh process, and its result carries `restarted: true`, shown as "<Language> restarted, earlier definitions are gone". "Restart <Language>" in a cell header kills the process without running. Process start-up time does not count towards the timeout.
- A run whose language has no executable ends with status `missing` and writes nothing.
- Variables: `ICellRunner.variables(noteKey, language)` sends the request line `{id, variables: true}` and the driver answers `{id, variables: [{name, type, summary}], truncated}` without running code: at most 200 entries sorted by name, `type` cut to 40 and `summary` to 80 characters (a cut ends with `…`), each value summarised on its own so one bad value never fails the list. The request is queued behind the note's runs of that language and checks for a live session inside the queue: with none it answers `{state: 'none'}` and never starts one. It never re-arms the idle timer and has no cancel; past 20 s the session is killed as a timed-out run would be. A reply that is not such a list answers `{state: 'failed'}` and the session stays.
- Math lines: `ICellRunner.runMath` evaluates a LaTeX expression of the prose in the note's `mathematica` driver after the cells above it, and answers with the result's LaTeX or an error. It writes no output block; its answer becomes an [inline result](#inline-results). The expression reaches the driver as data, never as code.

### Inline results

A result of a math expression written in prose is stored in the paragraph as a Pandoc span, so a reader sees it without running anything:

````markdown
The area is [$x^2 = 4$]{.labshelf-result engine=mathematica-14.1 source=3f9a1c0b7d2e} in total.
````

- The span is `[$<tex>$]{.labshelf-result engine=<engine> source=<source>}`: the text between the brackets is exactly one inline math (Pandoc's `$…$` rules), then the attribute block with the class `labshelf-result`, then `engine` and `source` in that order, one space between the parts. Pandoc and Quarto show the typeset math and drop the attributes.
- `tex` is the text between the dollar signs, as the user wrote it plus the result. `engine` is the engine and version that made it (`mathematica-14.1`); it is a non-empty word. `source` is a non-empty word: the first 12 hex characters of the SHA-256 of the JSON array `[<expression>, <cell>, …]`, the expression being the normalised LaTeX of the expression without its trailing `=` or `\approx`, and the cells being the code strings of every code cell above the result in note order (a cell below the result does not count). Editing the expression or any cell above makes the result out of date; editing a cell below does not.
- A span with `engine` missing, an unknown attribute or class, the attributes in another order, an unclosed attribute block, no math or two maths inside is not a result and is kept as text; `[$x$](url)` stays a link.
- A result whose LaTeX contains `$`, `]` or a line ending, or is empty, is never written: the writer refuses it and the editor shows an error.
- A result is read in paragraphs, headings, list items and quotes, never in code fences.
- The editor shows a result as typeset math after its inline math (one space between), and a result is a single atom: it is deleted whole, not edited. A math ending in `=` asks for an evaluation, one ending in `\approx` for a numeric one, and an equation for a solution; of a chain `a = b =` only the last expression is evaluated. A letter glued to digits or with an index (`w0`, `w_0`, `\omega_0`) is read as one name, so a value a cell gave it applies. A math whose asked result is unread or fails gets no result, a `?` mark and the reason in its hover card. A result whose `source` no longer matches its expression and the cells above is shown out of date, with Recompute in its hover card, which also shows how the math was read and the rewrites applied when the result was computed in the open editor. Notes the editor cannot compute for (read-only, no runner) show the result without those actions.

### Figures

A figure is a drawing, a function plot or a data chart made in the figure editor. It is the one figure block LabShelf writes: one top-level fenced div with the class `labshelf-figure`, holding these parts in this order:

`````markdown
::: {.labshelf-figure source=8c1e02d4a7f3}
```{=latex}
\makeatletter\@ifundefined{tikzpicture}{\iftrue}{\begin{tikzpicture}…\end{tikzpicture}\iffalse}\makeatother
```

![](data:image/png;base64,…){width=12cm fig-alt="Figure of sin(x)"}

```{=latex}
\fi
```

```{=labshelf-svg}
<svg xmlns="http://www.w3.org/2000/svg" …>…</svg>
```

```{=labshelf-figure}
{"v":1,"id":"0a1b2c3d","kind":"drawing",…}
```
:::
`````

- The LaTeX part is optional: the guard, a raw `latex` fence whose content is exactly `\makeatletter\@ifundefined{<macro>}{\iftrue}{<picture>\iffalse}\makeatother`, then the PNG line, then a raw `latex` fence holding exactly `\fi`. `<macro>` is `tikzpicture` for a drawing (a TikZ picture) and `pgfplotsset` for a plot or data figure (a pgfplots axis); the parts follow [Drawings](#drawings) and [Charts](#charts) respectively.
- The PNG line is optional for a plot or data figure and required for a drawing; it is the figure as last rendered.
- The SVG: a raw `labshelf-svg` fence with the drawing's SVG on one line; only a drawing has it.
- The model: a raw `labshelf-figure` fence with the model JSON on one line, in canonical key order.
- `source` is the first 12 hex characters of the SHA-256 of the picture inside the guard when there is one, else of the model JSON line; a block whose `source` differs was edited by hand. Line endings, blank lines, the 256 KB cap and what is kept as text follow [Charts](#charts).
- Readers also read a `labshelf-drawing` or `labshelf-chart` div (below) as a figure; LabShelf writes it back as a `labshelf-figure` block. Nothing writes those two divs any more.
- Images: `![alt](src)` reads `src` through `noteRelativePath` (beside the note, `../` up to the host's root, `(<my fig.png>)` and `%20` forms), a URL as is. A PDF shows as a "PDF figure · name" placeholder, a file that cannot be read as its alt text followed by "not found". An image with a `#fig-…` label shows its alt text as the caption under it; `@fig-…` references stay text. An image file pasted or dropped into an editable note with a files port is saved as `assets/<name>` beside the note (accents dropped, other characters made `-`, `-2`, `-3`… when the name is taken) and inserted as `![](assets/<name>)` at the caret or the drop point.
- Width and alignment: images and figures take Quarto's `width` and `fig-align` attributes, `![alt](assets/x.png){width=60% fig-align="left"}` and `::: {.labshelf-figure source=… width=60% fig-align="right"}`. Readers accept `width` beside other attributes and in any unit (`300px`, `3in`; a bare number is px) and keep it as written; `fig-align` is `left`, `center` or `right`, and anything else reads as centre. In an editable editor every image, figure (drawing or chart) and raw LaTeX table has a width field and three alignment buttons (Align left, Align center, Align right) at the top right of its full-width row, shown on hover or while in use, so they stay put whatever width or alignment is chosen; there is no drag handle. The field takes a percentage of the text column from 10 to 100 (10 is the floor, so the item never vanishes); typing previews it, Enter, a step or leaving the field commits it as one undo step, and Escape puts the saved width back. 100 % removes `width`, and centre, the default for all three kinds, removes `fig-align`; the other attributes and their order are kept. Without `width` an image shows at its natural size up to the column and a figure at the column width, both centred unless `fig-align` says otherwise. A figure editor rewrite keeps the opener's other attributes. Quarto applies an image's width and alignment; it does not apply a figure div's. A raw LaTeX table keeps its layout in the LaTeX, so the PDF follows: the width wraps the tabular in `\resizebox{0.6\linewidth}{!}{%` … `%` `}` (100 % removes the wrapper); the alignment is `\raggedright`, `\centering` or `\raggedleft` as the first line inside a `table` environment (an existing one is replaced in place), and a bare tabular is wrapped in `flushleft`, `center` or `flushright`. The editor writes centre explicitly; a table with none of these reads as natural width, centred.
- In the editor the block is one figure node: a drawing shows its SVG, a plot or data figure is drawn with Plotly. The note outline lists it as `Figure: <title or kind label>`.

The model is version `v: 1`: `{v: 1, id, kind, title?, data?, src?, traces, fns, vars, layout, panels?, drawing?, table?}`.

- `kind` is `drawing`, `plot` or `data`; `id` is 8 lowercase hex characters.
- A data figure holds the fields of a data chart (`data` or `src`, `traces`, `layout`); a trace may also name `ey`, the column of its symmetric Y errors, and an axis may carry a `unit`.
- A data figure may name `table`, the label of a table of its document that it follows (1 to 64 of `A-Z a-z 0-9 _ : . -`); its `data` is then that table, inline, never `src`. A model with `table` and `src`, or a bad label, is invalid; other kinds drop `table`.
  - The label of a pipe table is the Quarto id of its caption paragraph, the block right after it: `: <caption> {#tbl-<name>}` (or `Table: …`). The label of a LaTeX table (a `tabular`, `tabular*`, `tabularx` or `array`, outside `%` comments) is the first `\label{…}` of the `table` or `table*` float around it, or for a bare tabular a line holding only `\label{…}` right above it. In a note the LaTeX tables are those of raw `latex` blocks; in a project source, those of the file. When two tables have a label, the first wins.
  - A table's cells read as a chart table: a pipe table's header row names the columns; a LaTeX table's first row names them when none of its cells is a number and one has text, else the columns are `A`, `B`, …. A cell is `null` when blank, a number when it reads as one (also inside `$…$` or `\num{…}`, with a `−` minus, `{,}` decimal comma or `\,` spacing), else its text; a multicolumn cell sits in its first column.
  - A table that can make a chart shows a Chart button at its top right while it is hovered or holds the selection (the caret or cursor in it, the editor focused), in a note (a pipe table, or a LaTeX block while its table preview shows) and in a LaTeX source. Its menu lists the kinds the table can make, the suggested one first: Lines (lines and markers), Scatter, Area, Bars, Stacked bars and Pie need a column of numbers after the first; Heatmap and Surface 3D two such columns; Scatter 3D a numeric first column and two more. The suggested kind is Lines over a numeric first column and Bars over text. A LaTeX source offers only the kinds pgfplots draws (all but Pie, Heatmap and Surface 3D). The choice puts a data figure of that kind after the table (after its caption), following it: per series column one trace against the first column (Lines, Scatter, Area, Bars, Stacked bars with `barmode` `stack`); one trace over the first numeric column for Pie (labels from the first column); one trace over all series columns for Heatmap and Surface 3D (rows along the first column when it is numeric); X, Y and Z from the first three numeric columns for Scatter 3D. The axes are titled by their columns. A table without a label gets one first: a caption paragraph `: {#tbl-<id>}` after a pipe table, `\label{tab:<id>}` before `\end{table}` or above a bare tabular, `<id>` being the figure's id. Mod-Shift-Alt-G in a note charts the table at the selection as its suggested kind.
  - Each edit that changes a followed table rewrites, in the same undo step, every figure that follows it: its `data` and its pgfplots picture. In a note the PNG is kept until the edits pause, then drawn again outside the undo history. Text that comes from a peer, the disk or the host is not followed, as it holds its figures already. A figure whose table is missing keeps its last `data`. In the figure editor a following figure's table is read-only and names the table.
  - In a LaTeX source a figure is its picture between `% labshelf-figure <model JSON>` and `% end labshelf-figure` lines; Typst files have no figures.
- A plot holds `fns` and `vars`, `arrange` (`row` or `column`, how its panels are laid out; `row` when absent) and `panels`, a non-empty list of `{dims, layout}` with `dims` 2 or 3 and `layout` a chart layout. A function may name its `panel` (an index into `panels`, 0 when absent), `opacity` (0 to 1), `render` (`surface`, `mesh` or `both`) and `resolution` (`low`, `medium` or `high`). A function whose panel does not exist makes the model invalid.
- A drawing holds `drawing`, a drawing model (below).
- `traces`, `fns` and `vars` are lists in every kind, empty where unused; `layout` is required in every kind.

### Drawings

The drawing block is the earlier form of a drawing figure; LabShelf reads it and writes a [figure](#figures) instead. A drawing is a figure made in the note editor. It is stored in the item body as one top-level fenced div with the class `labshelf-drawing`, holding five parts in this order:

`````markdown
::: {.labshelf-drawing source=3f2a9c01b7de}
```{=latex}
\makeatletter\@ifundefined{tikzpicture}{\iftrue}{\begin{tikzpicture}[x=0.5cm,y=0.5cm]
\draw[->] (0,0) -- (4,0);
\end{tikzpicture}\iffalse}\makeatother
```

![](data:image/png;base64,…){width=6.35cm fig-alt="Drawing A B"}

```{=latex}
\fi
```

```{=labshelf-svg}
<svg xmlns="http://www.w3.org/2000/svg" …>…</svg>
```

```{=labshelf-drawing}
{"v":1,"points":[…],"items":[…]}
```
:::
`````

- The guard: a raw `latex` fence whose content is exactly `\makeatletter\@ifundefined{tikzpicture}{\iftrue}{<tikzpicture>\iffalse}\makeatother`. When TikZ is loaded, LaTeX typesets the `tikzpicture` and `\iffalse` skips the PNG; without TikZ, `\iftrue` lets the PNG through.
- The PNG: one Markdown image line `![](data:image/png;base64,…){width=<cm>cm fig-alt="<alt>"}`, the rendered drawing. `width` is its physical width, the drawing's extent at 0.5 cm per grid unit (the SVG's px width at 96 px per inch, rounded to 0.01 cm); readers also accept the line without it. In the alt, `\` and `"` are escaped with `\`; it holds no line break.
- The closing fence: a raw `latex` fence holding exactly `\fi`.
- The SVG: a raw `labshelf-svg` fence with the drawing's SVG, written on one line, which the editor shows.
- The model: a raw `labshelf-drawing` fence with the model JSON on one line, which the editor edits.
- `source` is the first 12 hex characters of the SHA-256 of the `tikzpicture` text with `\n` line endings. A block whose `source` differs from that hash was edited by hand: LabShelf still shows its SVG and model, and marks it hand-edited, so redrawing would overwrite the edit.
- LabShelf writes `\n` inside the block and converts it to the file's line ending; readers accept `\n` or `\r\n` and extra blank lines between the parts. A div holding anything else (a part missing or out of order, a different guard or closing fence, a paragraph between parts, an invalid model) is not a drawing and is kept as text. A block over 256 KB (262144 UTF-8 bytes) is not written and is not read as a drawing.
- A reader without LabShelf sees the TikZ figure in LaTeX output, the PNG in HTML, Word and other Pandoc or Quarto output (the `latex` fences are dropped there), and nothing of the `labshelf-svg` and `labshelf-drawing` fences, which Pandoc and Quarto skip.
- In the editor, a label, a function expression and an axes range or axis label are typed in a field placed in the drawing. A label or curve that does not parse shows its source in a red dashed box, the editor names it in a status line, and Done, Esc and a click outside do not commit while one is broken.

The model is version `v: 1`: `{v: 1, points, items}`.

- A point is `{id, x, y, label?, at?, dot, on?, shape?, style?}`. `id` is a non-empty string; `at` is one of the eight TikZ compass anchors (`north`, `south`, `east`, `west`, `north east`, `north west`, `south east`, `south west`); `dot` is a boolean; `on: {item, x}` pins the point to a function curve, `item` being the index of a `fn` item and `x` the math x. A point with a `shape` (`circle`, `box`, `round`, `ellipse` or `diamond`) is a node: its label sits inside an outline of that shape sized to the label, drawn with its `style`, no dot is drawn, and segments stop at the outline.
- An item has a kind `k`:
  - `seg`: `{a, b, arrow, bend?, label?, side?, marks?, style?}`, `a` and `b` point ids, `arrow` `none`, `end` or `both`, `side` `left` or `right`, `marks` 1, 2 or 3 equal-length strokes across its middle.
  - `curve`: `{pts, closed, ctrl?, arrow?, style?}`, a smooth curve through at least two point ids. `ctrl` has one entry per piece (one fewer than the points, or as many when closed with three or more points): `null` for the automatic smooth control points, or `[dx1, dy1, dx2, dy2]`, the two control points relative to the piece's start and end. `arrow` is `end` or `both`.
  - `ngon`: `{c, r, n, star?, tf?, style?}`, a regular polygon of `n` (3 to 24) corners on the circle of centre point `c` and radius `r`, the first corner at the top; with `star` (between 0 and 1) a star whose inner corners sit at `star × r`.
  - `ellipse`: `{c, rx, ry, tf?, style?}`, radii positive.
  - `arc`: `{c, r, from, to, close?, arrow?, tf?, style?}`, counter-clockwise from `from` to `to` degrees (`from < to ≤ from + 360`); `close` `sector` (through the centre) or `chord`; `arrow` `end` or `both`.
  - `angle`: `{a, o, b, r?, arcs?, label?, style?}`, the mark of the angle at vertex `o` between the rays to `a` and `b`, on its side under 180°: `arcs` (1 to 3) arcs of radius `r` (0.8 when absent), or a square when the angle is right; the label sits on the bisector.
  - `circle`: `{c, r, tf?, style?}`, `c` a point id, `r` positive.
  - `rect`: `{a, b, style?}`, opposite corners as point ids.
  - `poly`: `{pts, closed, style?}`, at least two point ids.
  - `text`: `{x, y, tex}`.
  - `axes`: `{id, o, x, y, sx, sy, ticks, xlabel?, ylabel?}`, `o` the id of the point at the origin, `x` and `y` ranges `[lo, hi]`, `sx` and `sy` grid units per math unit (positive), `ticks` a boolean.
  - `fn`: `{axes, expr, domain?, label?, style?}`, `axes` the id of an `axes` item, `domain` a range. `expr` is kept as written; an expression that does not parse leaves the model valid.
- Any item may carry a group id `g` (a non-empty string); items with the same `g` are selected, moved and transformed together.
- A transform `tf` is `{rot?, skew?, sx?, sy?}`: the shape is stretched by `sx` and `sy` (non-zero; negative mirrors), slanted by `skew` degrees along its own x (at most 85 either way), then turned by `rot` degrees, all about its centre point. Neutral parts (0, 0, 1, 1) are absent, and so is an empty `tf`. A circle with a transform is drawn as a path.
- A style is `{color?, dash?, thick?, fill?, opacity?}`, `dash` being `dashed` or `dotted`, `opacity` the fill's opacity between 0 and 1.
- Curves, polygons, stars, ellipses, arcs, angle marks and node outlines are written as straight and cubic Bézier pieces (an arc as cubics of at most 90°) in both the SVG and the TikZ, so both draw the same shape with base TikZ only.
- Points and axes share one id space. A model with an unknown `v`, an unknown kind, a duplicate id, an id that names nothing (a point id, an axes `o` or a `fn` `axes`), an `on.item` that is not a `fn`, a non-finite number or an empty or reversed range is invalid. Coordinates, radii, ranges and `on.x` are rounded to 0.01. Optional fields are absent when unused, and unknown keys are dropped.

### Charts

The chart block is the earlier form of a plot or data figure; LabShelf reads it and writes a [figure](#figures) instead. A chart is a function plot or a data chart made in the chart editor and shown with Plotly. It is stored in the item body as one top-level fenced div with the class `labshelf-chart`, holding these parts in this order:

`````markdown
::: {.labshelf-chart source=8c1e02d4a7f3}
```{=latex}
\makeatletter\@ifundefined{pgfplotsset}{\iftrue}{\begin{tikzpicture}
\begin{axis}[…]
\addplot[domain=-5:5, samples=100, color={rgb,255:red,31;green,119;blue,180}, no markers]{sin(x)};
\end{axis}
\end{tikzpicture}\iffalse}\makeatother
```

![](data:image/png;base64,…){width=16cm fig-alt="Chart of sin(x)"}

```{=latex}
\fi
```

```{=labshelf-chart}
{"v":1,"id":"0a1b2c3d","kind":"fn2d",…}
```
:::
`````

- The pgfplots part is optional. When present it is the guard, a raw `latex` fence whose content is exactly `\makeatletter\@ifundefined{pgfplotsset}{\iftrue}{<tikzpicture with axis>\iffalse}\makeatother`, then the optional PNG line, then a raw `latex` fence holding exactly `\fi`. With pgfplots loaded LaTeX typesets the picture and `\iffalse` skips the PNG; without it, `\iftrue` lets the PNG through.
- Without the pgfplots part the block holds only the optional PNG line, then the model.
- The PNG is optional: one Markdown image line `![](data:image/png;base64,…){width=<cm>cm fig-alt="<alt>"}`, the chart as last rendered. In the alt, `\` and `"` are escaped with `\`; it holds no line break.
- The model: a raw `labshelf-chart` fence with the model JSON on one line, in canonical key order.
- `source` is the first 12 hex characters of the SHA-256 of the pgfplots picture (with `\n` line endings) when the block has one, else of the model JSON line. A block whose `source` differs from that hash was edited by hand: LabShelf still reads it and marks it hand-edited, so rewriting it would overwrite the edit.
- LabShelf writes `\n` inside the block and converts it to the file's line ending; readers accept `\n` or `\r\n` and extra blank lines between the parts. A div holding anything else (a part missing or out of order, a different guard or closing fence, a paragraph between parts, a model that is not one line of valid JSON or not a valid model) is not a chart and is kept as text. A block over 256 KB (262144 UTF-8 bytes) is not written and is not read as a chart. An unedited chart is written back byte for byte.
- LabShelf writes the pgfplots part (`formatChartPgf`, `packages/core/src/qmd/chart/pgf.ts`) on every commit for a chart pgfplots can draw, and leaves it out for the rest, which are image-only. Mappable: a 2D function chart whose visible functions are `y`, `x`, `param` or `polar` with `rel` `=` (absent); a 3D function chart (`surface`, `param3d`, `curve3d`); a data chart of `scatter` (line, markers, area) and `bar` traces, or of `scatter3d` traces only, with its table at hand (inline, or read from `src`); a table over 2000 rows is plotted every n-th row (at most 2000 points, so pdflatex's main memory holds it), said in a `%` comment inside the picture, while the model keeps every row. Image-only: `pie`, `heatmap`, `contour`, `surface`, `mesh3d`, `histogram` and `box` traces, `implicit` functions, relations other than `=`, a chart whose functions are all hidden or that has no trace, and an expression that does not parse; `chartPgf` gives the reason in words for each. The picture is `\begin{tikzpicture}`, one `axis` (`\linewidth` wide, height from the layout aspect, 640 by 400 by default; `xmin`/`xmax`/`ymin`/`ymax` from the ranges, axis titles as labels, else for a data chart the name of the column all its traces share, `xmode=log`/`ymode=log`, `view={az}{el}` from the camera eye for 3D, Plotly's default eye (1.25, 1.25, 1.25) when none is stored), one `\addplot` or `\addplot3` per visible function or trace with `\addlegendentry` for a named one when the legend shows, then `\end{axis}` and `\end{tikzpicture}`. Expressions are printed in pgfmath syntax; a variable whose name is letters only and not a pgfmath name stays by name, declared once with its stored value (`declare function={a=1;}`), any other is inlined. A 2D function chart spans the editor's view (the ranges, -10 to 10 by default) with `unbounded coords=jump`, and `y`/`x` functions (400 samples by default) drop values outside the view (`restrict y to domain`), so a pole breaks the curve as in the editor; the axis sets `trig format plots=rad`, so trig functions take radians. Colours are written as `{rgb,255:red,R;green,G;blue,B}` from the light export palette. A chart with text in its X column (Y for horizontal bars) draws each category at its index, with `xtick={0,1,…}` and `xticklabels` holding the names escaped by `escapeLatexText`, so any name (`RK4_adaptive`, `Méthode`) prints as typed. An X column of ISO dates (`2026-02-01`, optionally with a time) is drawn as days after the first date, spaced by value, with at most six ticks labelled with their dates. A line (not markers alone, bars or 3D) breaks at a row with a missing value: the row is written with `nan` and the axis sets `unbounded coords=jump`.
- In a LaTeX source the figure editor opens with `latex: true`: the data mode offers only the chart types pgfplots draws (no Pie, Histogram or Box), and Insert figure or Done on a figure without a pgfplots picture writes nothing and keeps the editor open with the reason in a toast. Every insert that needs a package (a figure: `tikz` or `pgfplots` with `\pgfplotsset{compat=1.18}`; a linked table: `booktabs`; a linked image: `graphicx`; a listing: `listings` with an `\lstset` that turns off visible string spaces, or `minted`) loads it through `packageEdit` (`packages/core/src/latex/preamble.ts`) after the preamble's last `\usepackage`, and says so; a file without a preamble of its own gets a toast naming what its main file needs.
- The LaTeX document needs `\usepackage{pgfplots}` in its header (Quarto: `include-in-header`) for the picture to typeset; without it the guard lets the PNG through instead.
- A reader without LabShelf sees the pgfplots figure in LaTeX output, the PNG in HTML, Word and other output, and nothing of the `labshelf-chart` fence.
- In the editor the block is one chart node, shown with Plotly from the model. The note outline lists it as `Chart: <title or kind label>`. When Plotly cannot draw it, the node shows the stored PNG under the label "Shown as stored image".

The model is version `v: 1`: `{v: 1, id, kind, title?, data?, src?, traces, fns, vars, layout}`, a validated subset of a Plotly figure.

- `id` is 8 lowercase hex characters; `kind` is `data`, `fn2d` or `fn3d`.
- `data` is the inline table `{cols: [{name, values}]}`, each value a finite number, a string or `null`. A table whose model JSON would reach 65536 bytes is written instead as CSV (RFC 4180, comma, header row, `\n`) to `assets/<id>.csv` beside the note, and the model holds `src: "assets/<id>.csv"` instead of `data`. `src` is a relative path under `assets/` ending `.csv` with no `..`, `.` or empty segment; a model with both `data` and `src` is invalid.
- A table over 64 KB lives in `assets/<id>.csv` beside the note: the model holds `src` and no `data`. On save the CSV is written first, then the block, so a failed CSV write leaves the block unchanged. A table that shrinks back under the limit is stored inline again. Deleting a chart keeps its CSV.
- A chart whose CSV is not found (no file, a failed read, or a host without a note-files port) keeps the stored PNG, shows "Data file <src> not found", and its data grid is read-only; the chart is not rewritten from the missing table.
- A host gives the editor the `NoteFilesPort` (`packages/core/src/qmd/noteFiles.ts`): `read(path)` returns the bytes or null, `write(path, bytes)` and `pickTextFile(accept)` returns `{name, text}` (UTF-8, at most 10 MB) or null. A read takes any note-relative path: `noteRelativePath` reads a Markdown `src` as Quarto does beside the .qmd (Pandoc's `<…>` brackets dropped, percent escapes decoded) and `normalizeNotePath` drops empty and `.` segments and folds `a/..`, so only leading `..` segments climb above the note's folder; absolute and drive paths, backslashes and URLs are refused. The host bounds the climb with a root (`noteFilesPortFor(io, folder, root)`, `answerNoteFileRequest(..., root)`): a project's notes/ climb to the project folder (browser) or the workspace folder (VS Code notes editor), a Space note to its Space folder, a paper note stays in its paper folder. A write takes only what `safeNotePath` accepts: a relative POSIX path under `assets/` with no empty, `.` or `..` segment, backslash or drive letter. Over a webview boundary the port is the request `noteFile.read` / `noteFile.write` / `noteFile.pick` (each with a `requestId`; a write carries `base64`, a pick the `accept` list), wrapped in the reader's `noteFile` command, the library pane's `paper.noteFile` and the Spaces `space.noteFile` message, which add the note identity the host already uses. The host answers with a `NoteFileReply` `{type: "noteFile.reply", requestId, base64? | file? | error?}` under the same `requestId`: `base64` null is a missing file, `file` null a cancelled pick, `error` a failure. Core answers a request for every surface with `answerNoteFileRequest` (`packages/core/src/qmd/noteFileIo.ts`) over a `LibraryFileSystem`, a path join and a file picker, and never rejects: a thrown error becomes `error`. The reader (`ReaderHostPorts.noteFiles`), the library pane (`LibraryUiHost.noteFiles`) and Spaces (`ServeSpacesOptions.noteFiles`) each take an optional hook that returns the reply; without it they post `unsupportedNoteFileReply`, an `error` reply, so a client never waits.
- A trace is `{type, name?, x?, y?, z?, mode?, fill?, transpose?, colorscale?, color?, opacity?, showlegend?, orientation?, hole?, lineWidth?, markerSize?}`. `type` is one of `scatter`, `bar`, `pie`, `heatmap`, `contour`, `surface`, `mesh3d`, `scatter3d`, `histogram`, `box`. `x` and `y` are column letters (`A`…`Z`, then `AA`, `AB`, …) and `z` a list of them; `opacity` is between 0 and 1. `orientation` is `v` or `h` (a bar drawn horizontally, its X column on the vertical axis); `hole` is the donut hole of a pie, from 0 up to but not including 1; `lineWidth` and `markerSize` are positive numbers. `mode` is `lines`, `markers` or `lines+markers`; `colorscale` (on a trace or the layout) is one of `Blackbody`, `Bluered`, `Blues`, `Cividis`, `Earth`, `Electric`, `Greens`, `Greys`, `Hot`, `Jet`, `Picnic`, `Portland`, `Rainbow`, `RdBu`, `Reds`, `Viridis`, `YlGnBu`, `YlOrRd`. A `mode` or `colorscale` outside those lists is dropped on read (the key is absent and the model stays valid); any other bad value makes the model invalid. In the Plotly figure a line is mode `lines` and an area is a scatter with `fill: tozeroy`; heatmap, contour and surface take the trace colourscale, else the layout's, else `Viridis`, and show the colour bar; their z matrix has one row per table row and one column per `z` letter (transposed when `transpose` is true); text cells in a numeric column are drawn as gaps, except in the X column of a bar or box and the pie labels.
- A function is `{kind, rel?, expr, domain?, domain2?, steps?, color?, name?, hidden?}`: `kind` one of `y`, `x`, `param`, `polar`, `implicit`, `surface`, `param3d`, `curve3d`; `rel` one of `=`, `<`, `>`, `<=`, `>=`; `expr` a non-empty list of expressions, one per component, kept as written; `domain` and `domain2` ranges `[lo, hi]`; `steps` a positive integer or a pair of them. Sampled points are never stored.
- A variable is `{name, value, min?, max?, step?}`; `value`, the value last shown, is required.
- `layout` is `{xaxis, yaxis, zaxis?, legend, colorscale?, barmode?, fontSize?, width?, height?, camera?}`. `barmode` is `group` or `stack`; `fontSize` is a positive number. A chart with a surface, scatter3d or mesh3d trace draws its x, y and z axes (`zaxis`, else linear) and the camera in the Plotly 3D scene instead of the plane axes. An axis is `{title?, type, range?, ticks?, grid?}`, `type` `linear` or `log`, `range` `[min, max]` always in data units (on a `log` axis it reaches Plotly as `[log10(min), log10(max)]`, and a log range with a bound at or below 0 is left out, so the axis autoranges), `ticks` the positive tick step, `grid` whether grid lines show. The legend is `{show, x?, y?, orientation?}`, `orientation` `v` or `h`. The camera is the 3D view last shown, `{eye, center?, up?}`, each `{x, y, z}` rounded to 4 decimals.
- A model with an unknown `v`, kind, trace type or function kind, a bad column letter, a bad `src`, a missing required field or a non-finite number is invalid. Optional fields are absent when unused, and unknown keys are dropped.

## Merge

Two versions of one item file merge item by item, three-way against the device's base. When merges run: [library-format.md](library-format.md#conflict-copies).

- Items match by id. An item new on one side is kept; one both sides added is kept once.
- An edit wins over an untouched side. A delete wins over an untouched side but loses to an edit on the other side.
- An item both sides edited merges per attribute (a conflicting attribute keeps the file's value), per cell result (the later `ran` wins) and per body line (an [inline result](#inline-results) span is part of its line, so two sides that changed it conflict as a line), with overlaps kept between `<<<<<<< local`, `=======` and `>>>>>>> <other>` lines. If the merged body would leave a fence open, both versions are kept as two items with the same id.
- Without a base the result is the union by id, and no delete is honoured. A base that shares no item with one side counts as no base.
- The merged file is read again. If it would not hold the merged ids in the merged order, the merge fails and both files stay.
- The base never takes a copy's text, because a copy may be this device's own version.

## Manuscript links

"Insert from note" puts an equation or an output of a note into a manuscript and records where it came from in a comment, so the manuscript can later be compared with the note.

```
\begin{equation}
E = mc^2
\label{eq-energy}
\end{equation} % labshelf: notes/physics.qmd#eq-energy @3f2a9c01b7de
```

- The origin comment is the last thing on the `\end{equation}` line: `% labshelf: <note path>#<label> @<hash>` in LaTeX, `// labshelf: …` in Typst. A comment that does not match (no `#label`, a hash that is not 12 lowercase hex characters, extra text after the hash) is ignored, and the equation is not tracked.
- The note path is the POSIX path relative to the project folder (`notes/physics.qmd`), or `paper:<paper id>/notes.qmd` for a cited paper's notes.
- The label is the equation's `{#eq-…}` label with its `eq-` prefix, or the `cell` label of the output.
- The hash is the first 12 lowercase hex characters of the SHA-256 of the trimmed LaTeX between `\begin{equation}` and `\label{…}`. In Typst it covers the text between the `$` pair.
- The inserted block runs from `\begin{equation}` to the end of the comment line.
- An origin is in one of five states, from the recorded hash, the manuscript's current hash and the note's current equation hash:
  - `fresh`: neither changed.
  - `stale`: the note changed, the manuscript did not.
  - `diverged`: the manuscript changed, the note did not.
  - `both`: both changed.
  - `missing`: the note or its label is gone.
- The LabShelf editor recomputes the states when it opens, after each save of the manuscript, when the host reports a saved or changed note (VS Code: any `.qmd` saved in VS Code or changed in the workspace), and whenever its page takes focus or is shown again, which covers a note edited in another app or tab.
- Update replaces the whole inserted block, comment included, with the note's current text, and only for `stale`. It never overwrites a manuscript edit: `diverged` and `both` are refused.
- The Typst insert is not offered until a LaTeX to Typst converter exists.
- The list offers the equations and outputs of the project's notes, then of the cited papers' notes. An output whose `source` is out of date ([Outputs](#outputs)) is listed but not insertable.
- The writing checklist lists `stale`, `diverged`, `both` and `missing` origins under References, not `fresh` ones.
