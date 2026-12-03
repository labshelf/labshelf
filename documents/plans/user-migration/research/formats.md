# Reference-manager import/export: format research

Scope: Zotero 6/7 data, Zotero export formats, Mendeley, Paperpile, EndNote, RIS, CSL-JSON, best export for import into Zotero.
Researched 2026-12-02. "Source" lines give the URL; raw-GitHub URLs are the Zotero `main` branch (userdata schema version 131 on main; 121 at tag 6.0; 123 at tags 7.0 / 7.0.27). Anything not confirmed is marked UNCONFIRMED.

## 1. Zotero data directory and zotero.sqlite

### 1.1 Layout
- `zotero.sqlite` (metadata, notes, tags, annotations), `storage/<8-char key>/<file>` (imported attachments; linked files are NOT copied here), `zotero.sqlite.bak` / `.1.bak` (automatic backups, at most daily by default), `fulltext.sqlite`, plus `locate`, `logs`, `styles`, `translators`. Source: https://www.zotero.org/support/zotero_data
- Example storage folder name `N7SMB24A` (8 chars). Same page.
- `zotero.sqlite-wal` / `-shm` exist while open in WAL builds; the data-directory page says to keep the WAL with the DB when copying and never delete it after an unclean shutdown. Same page.

### 1.2 Locking and safe access
- Zotero opens the DB with `locking_mode=EXCLUSIVE` ("prevents access to Zotero database while Zotero is open"). Source: https://raw.githubusercontent.com/zotero/zotero/main/chrome/content/zotero/xpcom/db.js (comment at line 28, `DB_LOCK_EXCLUSIVE = true`). Same constant exists at tags 6.0 and 7.0 (same path with tag in place of `main`).
- Zotero 6 and 7 use `locking_mode` only; the `journal_mode` pragma/WAL handling appears only in `main` db.js (the 6.0 and 7.0 pragma lists contain no `journal_mode`). So a WAL file is not expected for Zotero 6/7 but can be for newer builds. Source: db.js at tags 6.0, 7.0, main.
- Official guidance: access "only in a read-only manner"; "A caching layer breaks the normal file-locking in SQLite that allows for safe concurrent file access"; writing while Zotero runs "can easily result in a corrupted database"; schema "can change between Zotero releases". Source: https://www.zotero.org/support/dev/client_coding/direct_sqlite_database_access
- Docs say "Before you copy, delete, or move any of these files, be sure that Zotero is closed." Source: https://www.zotero.org/support/zotero_data
- Docs say nothing about immutable mode or copying a live DB (the direct-access page does not address it). A file copy while Zotero is open may be mid-transaction: UNCONFIRMED how often this produces an unreadable copy.
- Recommended approach for an importer (design inference, not an official statement):
  1. Ask the user to close Zotero (or detect the lock: opening read-only fails with "database is locked").
  2. Copy `zotero.sqlite` (and `-wal`/`-shm` if present) to a temp dir, open the copy read-only (`mode=ro`), never the original.
  3. Fallback: `zotero.sqlite.bak` (stale by up to a day).
  4. Never write to the original. Do not move storage files.
- Zotero 7 local HTTP API (port 23119, "Allow other applications on this computer to communicate with Zotero"): UNCONFIRMED, not checked.

### 1.3 Schema (userdata.sql, verbatim column lists condensed)
Source for all of 1.3: https://raw.githubusercontent.com/zotero/zotero/main/resource/schema/userdata.sql (the file states "any changes made here must be mirrored in transition steps in schema.js::_migrateSchema()").

| Table | Key columns |
|---|---|
| `items` | itemID PK, itemTypeID, dateAdded, dateModified, clientDateModified (TIMESTAMP), libraryID, key (8-char, UNIQUE with libraryID), version, synced |
| `itemTypes` | itemTypeID, typeName (e.g. `journalArticle`), templateItemTypeID, display |
| `fieldsCombined` | fieldID, fieldName, label, fieldFormatID, custom (built-in `fields` + `customFields`) |
| `itemData` | (itemID, fieldID) PK, valueID -> `itemDataValues(valueID, value, valueNormalized)` |
| `baseFieldMappings` / `baseFieldMappingsCombined` | itemTypeID, baseFieldID, fieldID (maps type-specific fields, e.g. `bookTitle` -> base `publicationTitle`) |
| `creators` | creatorID, firstName, lastName, fieldMode (UNIQUE lastName,firstName,fieldMode) |
| `itemCreators` | itemID, creatorID, creatorTypeID, orderIndex |
| `creatorTypes` | creatorTypeID, creatorType (`author`, `editor`, ...) |
| `collections` | collectionID, collectionName, parentCollectionID (NULL = root), libraryID, key |
| `collectionItems` | collectionID, itemID, orderIndex |
| `tags` | tagID, name (UNIQUE) |
| `itemTags` | itemID, tagID, type (INT) |
| `itemNotes` | itemID PK, parentItemID, note (HTML), title |
| `itemAttachments` | itemID PK, parentItemID, linkMode, contentType, charsetID, path, syncState, storageModTime, storageHash, lastRead |
| `itemAnnotations` | itemID PK, parentItemID (NOT NULL -> itemAttachments.itemID), type, authorName, text, comment, color, pageLabel, sortIndex, position, isExternal (+ textNormalized/commentNormalized on main) |
| `deletedItems` | itemID PK, dateDeleted (trash; also real `items` rows, must be excluded) |
| `libraries` | libraryID, type, editable, filesEditable, version, lastSync, archived |
| `groups` | groupID, libraryID (UNIQUE), name, description |
| `version` | schema TEXT PK, version INT (rows `userdata`, `system`, `triggers`, ...) |

Details verified in source (item.js / attachments.js / annotations.js / schema.js on main, https://raw.githubusercontent.com/zotero/zotero/main/chrome/content/zotero/xpcom/...):
- Titles, DOI, dates, etc. are NOT columns: join `itemData` -> `fieldsCombined` (fieldName) and `itemDataValues`. Field names are camelCase (`publicationTitle`, `DOI`, `abstractNote`, `date`, `url`, `extra`). The `date` value is stored as a multipart string (UNCONFIRMED exact format; commonly `YYYY-MM-DD <original text>`).
- `creators.fieldMode`: 0 = two-field name, 1 = single-field name (item.js documents `firstName`/`lastName`/`fieldMode`; value meaning from general Zotero knowledge, UNCONFIRMED in source read).
- `itemTags.type`: 0 manual, 1 automatic (UNCONFIRMED; not verified in tags.js).
- Notes, attachments and annotations are all rows in `items` (itemTypes `note`, `attachment`, `annotation`); child ones point to a parent via `parentItemID`. Standalone notes/attachments have NULL parentItemID. Source: userdata.sql tables above; translate_item.js filters `itemType == 'annotation'` out of exports.
- Library IDs: the user library is libraryID 1 (`INSERT INTO libraries ... VALUES (1, 'user', 1, 1)`), publications is 4, group libraries get other IDs via `groups`. Source: schema.js line 3037-3038. Filter on `libraryID = 1` for the personal library; group libraries are separate.

### 1.4 Attachments
- `linkMode` constants: 0 = IMPORTED_FILE (file in `storage/<key>/`), 1 = IMPORTED_URL (snapshot), 2 = LINKED_FILE (file outside storage), 3 = LINKED_URL (web link, no file), 4 = EMBEDDED_IMAGE. Source: attachments.js lines 35-39.
- `path` format: stored files use `storage:<filename>` (resolved to `<dataDir>/storage/<item key>/<filename>`); linked files use an absolute path, or `attachments:<relative path>` when a Linked Attachment Base Directory is set (`BASE_PATH_PLACEHOLDER = 'attachments:'`, resolved against pref `baseAttachmentPath`). Very old libraries may have relative paths without a prefix. Source: attachments.js lines 41, 336, 2865-2916; item.js ~3670.
- `storage/<key>/` uses the attachment item's own `key`, not the parent's. The reader type (PDF/EPUB/HTML) is derived from `contentType` (annotation parents must be PDF, EPUB or HTML snapshot). Source: item.js ~2305-2312.
- `contentType` is a MIME string (e.g. `application/pdf`); `parentItemID` NULL = standalone attachment.

### 1.5 Annotations (Zotero 6+ / 7)
- `type`: 1 highlight, 2 note, 3 image, 4 ink, 5 underline, 6 text. Source: annotations.js lines 31-36.
- `color`: `#rrggbb` lowercase hex (validated by `/#[a-f0-9]{6}/`). Source: item.js ~4590.
- `sortIndex` formats: PDF `^\d{5}\|\d{6}\|\d{5}$` (e.g. `00157|000679|00223`), EPUB `\d{5}\|\d{8}`, HTML `\d{7,8}`. Source: item.js ~4597-4620. Meaning per a Zotero developer: page index | closest text offset | Y from top. Source: https://groups.google.com/g/zotero-dev/c/1BZJIJ-Gd0o (developer statement; not verified in source).
- `position` (PDF) is JSON `{"pageIndex": <0-based>, "rects": [[x1,y1,x2,y2], ...]}`; ink uses `paths` instead of `rects`. Type from https://raw.githubusercontent.com/zotero/reader/master/src/common/types.ts (`PDFPosition = {pageIndex, rects?, paths?, nextPageRects?}`).
- Coordinates: PDF page user space (points), origin bottom-left, rect order [left, bottom, right, top] with x1<x2, y1<y2. Source: zotero-dev thread above and forum confirmation it cites. Example row `{"pageIndex":157,"rects":[[77.193,338.542,317.51,352.032]]}` (same thread).
- `text` = highlighted/underlined text; `comment` = user comment; `pageLabel` = displayed page label (string, may differ from pageIndex+1); `authorName`; `isExternal` = 1 for annotations read from the PDF file (not DB-owned, read-only). Source: annotations.js 139-163.
- Zotero stores annotations in the DB, not in the PDF: https://www.zotero.org/support/kb/annotations_in_database

### 1.6 Zotero 6 vs 7 differences that matter
- `itemAnnotations` already exists in userdata schema 121 (tag 6.0) and 123 (tag 7.0) with the same columns; main adds `textNormalized`/`commentNormalized`. Source: userdata.sql at tags 6.0 and 7.0.
- Schema version changes (121 -> 123 -> 131 on main): query `SELECT version FROM version WHERE schema='userdata'` and branch; do not assume the newest layout. Source: userdata.sql first line per tag; schema.js `_updateDBVersion`.
- Zotero 7 data dir default and layout unchanged from 6 (same page as 1.1). UNCONFIRMED: any 6 -> 7 table renames (none found in the tables above).
- Zotero upgrades the DB on first open by a newer version; a DB from a newer Zotero may be unreadable by older versions (general; not source-checked).

## 2. Zotero export formats

### 2.1 How export works
- Menus: right-click library / "Export Collection…" / "Export Items…". Zotero recommends "Zotero RDF with files and notes for the most complete transfer"; warns an export is not a proper backup, reimported items get new Date Added/Modified, some fields may change or be missing. Source: https://www.zotero.org/support/kb/exporting
- With "Export Files" ticked, the engine creates a folder `<Name>/` containing `<Name>.<ext>` and `files/<attachmentItemID>/<original filename>` (code: `defaultPath = "files/" + attachment.id + "/" + attachFile.leafName`; folder + `name.ext`). Source: https://raw.githubusercontent.com/zotero/zotero/main/chrome/content/zotero/xpcom/translation/translate_item.js (`exportFiles`, `_attachmentToArray`).
- "Include Annotations" under Export Files embeds Zotero DB annotations into the exported PDFs as real PDF annotations (`Zotero.PDFWorker.export`). Source: translate_item.js ~1395; https://www.zotero.org/support/kb/annotations_in_database
- DB annotations are never exported as items/records (filtered out in `setAll`). Source: translate_item.js line 1221-1225.

### 2.2 BibTeX (Zotero core translator)
Source for this subsection: https://raw.githubusercontent.com/zotero/translators/master/BibTeX.js
- File field export syntax: `file = {<title>:<path>:<mimeType>;<title2>:<path2>:<mime2>}` with `;` between attachments, `:` between parts, backslash-escaping of `\ : ;`. Example from the translator tests: `file = {Test:files/47/test2.pdf:application/pdf}` and `file = {Test1:files/47/test2.pdf:application/pdf;Test2:files/46/test2-min.pdf:application/pdf}`; a typical full export is `file = {Full Text PDF:files/123/name.pdf:application/pdf}` (title is the attachment's title; the 123 is the attachment item ID).
- Without "Export Files" the path is the absolute local path (`attachment.localPath`). With it, the relative `files/<id>/<name>` path.
- Linked-file examples escape colons: `file = {Test:E\:\\some\\random\\folder\\test2.pdf:application/pdf}`.
- Tags -> `keywords = {a, b, c}` (comma+space joined). Notes -> one `annote = {…}` field per note when "Export Notes" is on (HTML stripped via unescapeHTML). Extra -> `note = {…}`.
- Collections: the export translator declares `getCollections: true` but writes no collection structure. BibTeX export has no collections. (Code read: only attachments, notes, tags, extra are written.)
- Display options: Character Encoding (UTF-8), Export Notes (default on), Export Files (default off).
- Type map Zotero -> BibTeX: journalArticle/magazineArticle/newspaperArticle -> article; book -> book; bookSection -> incollection; conferencePaper -> inproceedings; thesis -> phdthesis; report -> techreport; manuscript -> unpublished; letter/interview/film/artwork/webpage -> misc; patent -> patent.
- BibTeX import:
  - `keywords`/`keyword` split on `,` or `;` (`/\s*[,;]\s*/`).
  - `annote`, `comment`, `review`, `notes` -> child notes.
  - `file` parsed as `title:path:mime` records separated by `;` (also 1-field records); `pdf` and `path` fields -> PDF attachments; Mendeley's `$\backslash$` escaping is handled.
  - JabRef groups: `@comment{jabref-meta: groupsversion:3;}` + `@comment{jabref-meta: groupstree:…}` are parsed into Zotero collections (only `ExplicitGroup`; format 3). So BibTeX CAN carry a collection tree if the importer emits JabRef group metadata (UNCONFIRMED in practice, read from translator code only).

### 2.3 Zotero RDF
Source: https://raw.githubusercontent.com/zotero/translators/master/Zotero%20RDF.js
- Collections are exported as `z:Collection` resources with `dc:title` and `dcterms:hasPart` pointing to child collections (recursive) and to items: full hierarchy preserved.
- Notes: `bib:Memo` with `rdf:value` (HTML), linked with `dcterms:isReferencedBy`; note tags and relations kept.
- Attachments: child attachment resources linked via `link:link`, with `z:path` = `files/<id>/<name>` when files are exported; tags via `dc:subject`; related items via relations.
- Options: Export Notes, Export Files (both default as in translator header; exportFileData false by default).
- Annotations: the RDF translator has no annotation handling; DB annotations are excluded by the engine. Only "Include Annotations" (embedded into the exported PDFs) carries them. Sources: ZRDF.js (no match for "annotation"), translate_item.js line 1221.
- Zotero's own recommendation for the most complete transfer is RDF with files and notes: https://www.zotero.org/support/kb/exporting

### 2.4 CSL JSON (Zotero)
Source: https://raw.githubusercontent.com/zotero/translators/master/CSL%20JSON.js (and section 7 below).
- Metadata only: no attachment/file paths, no collections, no tags, no annotations in the standard CSL-JSON export (nothing in the translator file touches attachments). UNCONFIRMED that tags are absent: CSL has `keyword` but I did not verify the export maps tags to it.

### 2.5 Better BibTeX
- Adds its own export formats to Zotero's export dialog; custom fields via `tex.` prefix lines in Extra; `tex.entrytype` overrides entry type. Source: https://retorque.re/zotero-better-bibtex/exporting/
- `file` field with "Export Files": same `title:path:mime` syntax as core BibTeX; forum reports of absolute paths vs. relative paths depending on settings. Source: https://forums.zotero.org/discussion/comment/332182 (user reports, UNCONFIRMED against BBT docs).
- Collections / `groups` field (BBT writes JabRef group metadata): UNCONFIRMED; the BBT docs I fetched do not cover it.

### 2.6 Import side (what Zotero does with files)
- Attachment paths in imported files that are relative resolve against the directory of the import file (translator `baseURI`; `_parsePathURI` resolves with `newURI(path, "", baseURI)`). Import dialog option "Copy files to the Zotero storage folder" (stored) vs link in place (`linkFiles`). Source: https://raw.githubusercontent.com/zotero/zotero/main/chrome/content/zotero/xpcom/translation/translate_item.js lines 37-73, 719-880.
- Zotero imports embedded PDF annotations as read-only "external" annotations: they show in the Zotero reader with a lock icon; File -> "Import Annotations…" in the reader converts them to DB annotations and REMOVES them from the PDF. Source: https://www.zotero.org/support/kb/annotations_in_database
- Standard PDF /Annots (highlight, underline, text/note) are therefore picked up by Zotero 7 automatically when the PDF is opened or attached. The docs do not list exactly which /Annots subtypes are recognised: UNCONFIRMED (highlight/underline/note/ink/text/square/image per the type table are the Zotero-side types).

> Sample files referenced below were read from their public URLs and are not stored in the repo (unclear licences, personal ids); tests use hand-made fixtures that follow these layouts.

## 3. Mendeley

Marking scheme (plan user-migration, 7.1): nobody on the project has a Mendeley or Paperpile account, so no sample comes from the user. Every sample is a public file with a stated URL. CONFIRMED (sample <file>) = seen in a file under `samples/` (all in `documents/plans/user-migration/research/samples/`); CONFIRMED (docs <URL>) = stated by that page; UNCONFIRMED = no public source found, not guessed.

### 3.1 Mendeley Reference Manager (MRM, current) and Desktop: what is exported
- Export formats: BibTeX (.bib), RIS, EndNote XML (.xml), and in MRM also Microsoft Word (.xml). "The export contains reference Metadata. PDFs are referenced, but not directly exported." CONFIRMED (docs https://www.elsevier.support/mendeley/answer/how-can-i-export-my-library and https://www.mendeley.com/guides/mendeley-reference-manager/08-exporting-references). MRM steps: select references, "Export" in the action panel, pick the format; Desktop: File > Export.
- An older Elsevier page (updated 2019-04-08, may be out of date): "This export does not currently include your PDFs and annotations". Source: https://www.elsevier.support/mendeley/answer/can-i-export-my-references-from-the-mendeley-reference-manager
- PDFs with annotations: per-file export from the PDF viewer ("Export PDF with Annotations"); annotations are stored in Mendeley's account/database, not in the PDF. Source: https://www.elsevier.support/mendeley/answer/how-do-i-export-pdf-files-and-annotations-from-mrm (title only; steps via search summary). Details beyond that UNCONFIRMED.
- Folders: a Zotero developer states Mendeley's export formats "don't contain folders, various metadata fields (date added, favorite, and others), or PDF annotations" (Zotero forum post, August 2025, https://forums.zotero.org/discussion/126357/migrate-without-synching-mendeley-desktop, from search summary; not an official Mendeley statement). Contradicted for the legacy Desktop BibTeX by `mendeley-groups` below.

### 3.2 Mendeley BibTeX: confirmed layouts

**Mendeley Desktop (legacy), 1.17.13 header.** Sample `samples/mendeley-desktop-1.17.13-excerpt.bib` (public sample https://gist.github.com/GandalfSaxe/4ca72ed004b832f4721e5274e2f1bb48).
- File opens with the plain-text (not `%`) lines "Automatically generated by Mendeley Desktop 1.17.13", "Any changes to this file will be lost if it is regenerated by Mendeley.", "BibTeX export options can be customized via Preferences -> BibTeX in Mendeley Desktop". CONFIRMED (sample mendeley-desktop-1.17.13-excerpt.bib)
- Entries `@article{Such2017,` ... fields one per line with NO indent, alphabetical order, `name = {value},`, last field without comma, closing `}` at column 0, no blank line between entries. Fields seen: `abstract`, `archivePrefix = {arXiv}`, `arxivId`, `author` (`Last, First and Last, First`), `doi`, `eprint`, `file`, `isbn`, `issn`, `pages` (`1--13`), `pmid`, `title = {{...}}` (double braces), `url`, `year`. CONFIRMED (sample mendeley-desktop-1.17.13-excerpt.bib)
- `file = {:Users/gandalf/Library/Mobile Documents/com{\~{}}apple{\~{}}CloudDocs/-Sync/Mendeley/Such et al/Such et al. - 2017 - ....pdf:pdf}`: form `{:<path>:pdf}` (empty description before the first colon, path, type `pdf`), the path has no leading slash on macOS, `~` is written `{\~{}}`. CONFIRMED (sample mendeley-desktop-1.17.13-excerpt.bib)

**Mendeley Desktop entries (versions not stated by their repositories).** Sample `samples/mendeley-desktop-entries.bib`; each entry carries its own source URL in a `%` comment above it.
- `mendeley-groups = {Brown Bag Lunch}`: folder membership as ONE string; nested folders as a slash-joined path, `mendeley-groups = {PhD/Techniques/SA/methods}`. CONFIRMED (sample mendeley-desktop-entries.bib; also public examples https://github.com/samuelemf/Mentex and https://github.com/SALib/SALib). Only one group per entry appears in the samples; how an item in several folders is written (separator) is UNCONFIRMED (no public sample found).
- `keywords = {a,b,c}` (comma, no space) and `mendeley-tags = {bessel\_functions,numerical\_physics}`: `mendeley-tags` repeats the user's own tags; `keywords` holds those plus publisher keywords; underscore escaped as `\_`. An entry may have `keywords` that are a superset of `mendeley-tags` (e.g. `keywords = {...,elementary effects,morrismethod}` with `mendeley-tags = {elementary effects,morrismethod}` in SALib); the Desktop entries sample shows the first form. CONFIRMED (sample mendeley-desktop-entries.bib, entry AMO86; the superset form is seen in public file https://github.com/SALib/SALib/blob/b02b608dbe63cb0eb98fbb6ee234f26282e35b3b/paper/paper.bib, not copied).
- `file` forms: `{:home/valandil/Documents/.../x.pdf:pdf}` (Linux path, no leading slash); `{:Users/mira/Dropbox (OIST)/Papers/Imported/Kohmoto.pdf:pdf}` (spaces and parentheses unescaped); Windows `{:C$\backslash$:/Users/Timofey Mukha/Dropbox/Library/Jarrin - LES inflow generation .pdf:pdf}` (drive colon after `C$\backslash$`; accents as `{\"{O}}`). CONFIRMED (sample mendeley-desktop-entries.bib). Also seen in public files (not copied): empty `file = {},` when an entry has no PDF (https://github.com/combiz/scFlow/blob/23e02007392a25bc08992ef0ccc2907421d6b3e0/inst/bibtex/references.bib, CONFIRMED docs of that file only); `file = {:D\:/Users/.../x.pdf:pdf}` with the colon escaped differently (Zotero forum, https://forums.zotero.org/discussion/78688/mendeley-zotero-via-bibtex-links-to-attached-files-are-lost). Multiple files per entry: records separated by `;`, e.g. `file = {:Users/x/Adams\_Huaynaputina.pdf:pdf;::}` (Zotero BibTeX translator tests, https://raw.githubusercontent.com/zotero/translators/master/BibTeX.js).
- JabRef's parser test confirms the Windows form `:C$\backslash$:/Users/XXXXXX/AppData/Local/Mendeley Ltd./Mendeley Desktop/Downloaded/<name>.pdf:pdf` with an empty description: https://github.com/JabRef/jabref/blob/main/jablib/src/test/java/org/jabref/logic/importer/util/FileFieldParserTest.java (CONFIRMED docs of that test).
- Default Desktop download folder (inside the `file` path): `.../Mendeley Ltd./Mendeley Desktop/Downloaded/<Author> - <year> - <title>.pdf` on Windows and Linux (`home/<user>/.local/share/data/Mendeley Ltd./Mendeley Desktop/Downloaded/...`), `Library/Application Support/Mendeley Desktop/Downloaded/...` on macOS. CONFIRMED (sample mendeley-desktop-entries.bib, entries of public repos eddylicious, M4; and public file scFlow above). Files outside `Downloaded/` live under whatever folder the user picked (e.g. `.../Mendeley/<Author et al>/<name>.pdf`).
- Names in the `file` path follow "Author et al. - year - Title.pdf"; titles are cut at about 100 characters (SEEN in public file scFlow and in the gist: "...Competitive Alternative for Training Deep Neural Networks for Reinforc.pdf"). CONFIRMED (sample mendeley-desktop-1.17.13-excerpt.bib).

**Mendeley Reference Manager 2.150.0 (macOS).** Sample `samples/mendeley-reference-manager-2.150.0.bib` (public sample https://github.com/dknauss/Borges/blob/7b89f04541206070e83214cc3cb7b2ce07aaeaf5/src/lib/__fixtures__/reference-manager-exports/contributed/mendeley-reference-manager.bib, GPL-2.0-or-later, 9 works, items exported from a collection, default options).
- No header comment, no blank line between entries, entries indented THREE spaces, fields alphabetical, closing `}` at column 0, LF. `title = {The Structure of Scientific Revolutions}` (single braces, unlike Desktop's `{{...}}`). `author = {Thomas S Kuhn}` or `{Charles R Harris and K Jarrod Millman and Stéfan J van der Walt}`: First Last, periods dropped, UTF-8 not LaTeX-escaped. `issue = {7825}` instead of `number`. `city = {Chicago}` instead of `address`. `pages = {357-362}` single hyphen. CONFIRMED (sample mendeley-reference-manager-2.150.0.bib)
- Types seen: `@book`, `@article`, `@inbook`, `@phdthesis` (also used for a master's thesis), `@techReport`; cite keys `Kuhn1962`, non-ASCII letters dropped (`Gdel1931`). CONFIRMED (sample mendeley-reference-manager-2.150.0.bib; "knownGaps"/"quirks" in https://github.com/dknauss/Borges/blob/7b89f04541206070e83214cc3cb7b2ce07aaeaf5/src/lib/__fixtures__/reference-manager-exports/manifest.json)
- `file`, `mendeley-groups`, `mendeley-tags`: NONE of the three occurs in this sample (the works had no PDFs and were exported from a collection; keywords were not set either). Whether MRM writes `file = {...}` for a PDF and `mendeley-groups` for a folder: UNCONFIRMED (no public MRM export with a PDF found). A library guide lists `mendeley-groups` and `file` among fields Mendeley adds to exports (https://trybibby.com/learn/mendeley-to-bibtex, from search summary; version not stated). Adapter note: treat all three as optional.
- `keywords = {Analytical Chemistry,Atmospheric Chemistry,...}` comma without space, `month = {12}` numeric, `abstract` present in MRM exports with 3-space indent. CONFIRMED (docs https://github.com/typst/webapp-issues/issues/369, a user's MRM export shown in the issue body; no `file`, no `mendeley-groups` there either).
- Cite keys: `Author` + `year`, no title word; a missing key is written as `@misc{,` (Borges PR https://github.com/dknauss/Borges/pull/199, CONFIRMED docs). Mendeley will not export an entry without a key in older Desktop (https://github.com/rdiaz02/Adios_Mendeley, CONFIRMED docs).
- Zotero's BibTeX importer already copes with `$\backslash$`, `\~{}`, `{:path:pdf}` and `;`-separated records (see 2.2).

### 3.3 Mendeley RIS: confirmed layout
**MRM 2.150.0.** Sample `samples/mendeley-reference-manager-2.150.0.ris` (public sample https://github.com/dknauss/Borges/blob/7b89f04541206070e83214cc3cb7b2ce07aaeaf5/src/lib/__fixtures__/reference-manager-exports/contributed/mendeley-reference-manager.ris, provenance in `samples/mendeley-reference-manager-2.150.0.ris.source.txt`).
- LF line endings, `TAG  - value`, records `TY  - ...` to `ER  -` (no trailing space, no blank line between records). Tags seen: `TY` (BOOK, JOUR, CHAP, GEN for the master's thesis), `AU` (`Last, First M`, one per line), `TI`, `T2` (journal or book title), `PY` (year only), `DO`, `IS`, `VL`, `SP`, `EP` (pages split), `PB`, `CY`. Not present: `DA`, `LA`, `KW`, `AB`, `L1`, `N1`, `UR`. CONFIRMED (sample mendeley-reference-manager-2.150.0.ris)
- MRM's own RIS IMPORT drops CPAPER, EDBOOK and ELEC records (3 of 12 sample works lost) (https://github.com/dknauss/Borges/pull/199, CONFIRMED docs); irrelevant for reading an export but explains why the sample holds only 9 records.
- File link (`L1`): a Zotero forum post shows a Mendeley RIS line `L1  - file:///D:/Users/Steffen/Documents/Literatur/pdf/Mendeley/Artikel/Petrauskas, Rupšys - 2010 - Latest Trends on System.pdf` i.e. a `file:///` URL with forward slashes (https://forums.zotero.org/discussion/78688/mendeley-zotero-via-bibtex-links-to-attached-files-are-lost; Mendeley version not stated; CONFIRMED docs of that post for that version only). Whether MRM 2.x writes `L1` and where keywords/tags (`KW`) and notes (`N1`) go: UNCONFIRMED. A Zotero forum report says tags are in the BibTeX but not in the RIS (Paperpile forum https://forum.paperpile.com/t/mendeley-export-attached-files-tags/6591, and https://forums.zotero.org/discussion/127529/tags-not-importing says BibTeX/RIS "does not transfer any of the metadata like tags"; both user reports).
- Folders/collections in RIS: UNCONFIRMED; Zotero forum posts say neither .bib nor .ris carries collections (https://forums.zotero.org/discussion/comment/140211/).

### 3.4 Mendeley Desktop (legacy) local data, Zotero importer
- Local sqlite: `<email>@www.mendeley.com.sqlite`; Windows `%LOCALAPPDATA%\Mendeley Ltd.\Mendeley Desktop\`, macOS `~/Library/Application Support/Mendeley Desktop/`, Linux `~/.local/share/data/Mendeley Ltd./Mendeley Desktop/`. Source: https://www.zotero.org/support/kb/mendeley_local_import
- Newer Desktop versions (after 1.18) encrypt the DB, which blocks reading it; Zotero's guide asks users to install 1.18 (installers no longer offered by Elsevier). Same source.
- Zotero main now contains a decryptor for the encrypted Desktop DB: header comment "Mendeley encrypts the local library with the SQLite Encryption Extension ... The 256-bit key is a constant compiled into Mendeley Desktop ... XOR-folded with the account's profile UUID, which is the database filename stem. Pages are encrypted with AES-256-OFB". Source: https://raw.githubusercontent.com/zotero/zotero/main/chrome/content/zotero/import/mendeley/mendeleyDecrypt.mjs (whether in a released Zotero: UNCONFIRMED).
- Tables read by Zotero's importer: Documents, DocumentContributors, DocumentUrls, DocumentTags, DocumentKeywords, Folders, DocumentFolders, DocumentFiles, FileHighlights + FileHighlightRects, FileNotes, Groups, Profiles. Source: https://raw.githubusercontent.com/zotero/zotero/main/chrome/content/zotero/import/mendeley/mendeleyImport.mjs.
- Online import ("Mendeley Reference Manager (online import)") logs into the user's account and pulls "all data, including the full folder structure"; files only if synced to Mendeley's servers; group libraries not importable directly; unsupported fields go into Extra; full local export is no longer possible. Source: https://www.zotero.org/support/kb/mendeley_import
- Implementation uses the Mendeley web API `https://api.mendeley.com` (OAuth/direct-password token flow), media types `application/vnd.mendeley-folder.1+json`, `vnd.mendeley-document-with-files-list+json`, `vnd.mendeley-annotation.1+json`, `vnd.mendeley-group-list+json`. Source: mendeleyAPIUtils.js and mendeleyImport.mjs (same directory as above).
- Mendeley annotation model (API): types `highlight`, `sticky_note`, `note` (general note, discarded); positions `{page, top_left{x,y}, bottom_right{x,y}}`; color `{r,g,b}`; keyed to document by `filehash`. Zotero converts highlights to rects and sticky notes to note annotations. Source: mendeleyImport.mjs `_getDocumentAnnotationsAPI`.
- Citations: Zotero can relink Mendeley Desktop citations (6.0.19+); Mendeley Cite citations cannot be read. Source: mendeley_import page above.
- Mendeley keeps folders as tags named "Folder - <name>" in the local search index (a user's migration write-up, https://slhck.info/software/2026/04/02/migrating-mendeley-desktop-bibdesk.html; user report, UNCONFIRMED against Mendeley).

### 3.5 Sources (section 3)
- Public samples copied: https://gist.github.com/GandalfSaxe/4ca72ed004b832f4721e5274e2f1bb48; https://github.com/samuelemf/Mentex/blob/4f82e4caa0616bcd1964d668f204e0d8d94fc002/resources/citations.bib; https://github.com/SALib/SALib/blob/b02b608dbe63cb0eb98fbb6ee234f26282e35b3b/paper/paper.bib; https://github.com/joeydumont/complex_bessel/blob/1c0b9ea839077031f4b53e77a23a4f5e3e6f84fb/ref.bib; https://github.com/albi3ro/M4/blob/ccd27d4b8b24861e22fe806ebaecef70915081a8/bibliography.bib; https://github.com/timofeymukha/eddylicious/blob/25b5e947586a5e8e3b75f699564187c7335a72b1/docs/bibl.bib; https://github.com/dknauss/Borges/tree/7b89f04541206070e83214cc3cb7b2ce07aaeaf5/src/lib/__fixtures__/reference-manager-exports/contributed (MRM 2.150.0 .bib and .ris).
- Docs/pages: https://www.elsevier.support/mendeley/answer/how-can-i-export-my-library; https://www.mendeley.com/guides/mendeley-reference-manager/08-exporting-references; https://github.com/typst/webapp-issues/issues/369; https://github.com/dknauss/Borges/pull/199; https://forums.zotero.org/discussion/78688/mendeley-zotero-via-bibtex-links-to-attached-files-are-lost.
- No assembled-from-docs sample was needed for Mendeley: a field no public source confirms (MRM `file`, MRM `mendeley-groups`, MRM RIS `L1`/`KW`) is left out of the samples.

## 4. Paperpile

Marking as in section 3. Samples in `documents/plans/user-migration/research/samples/`.

### 4.1 Export scope
- Export scope: "a folder, a label, selected references, or your complete Paperpile library"; formats BibTeX, RIS, CSV, JSON. JSON "contains data in Paperpile's internal data format, including all user-editable metadata, attachments, folders, and labels" and "can't be re-imported into Paperpile". "PDFs are not included in your library data export." Source: https://d36wwddjd21ld7.cloudfront.net/h/export-library-data/ (Paperpile help mirror), CONFIRMED (docs). Menu path in the app: cogwheel > Settings > Export > Export to JSON (https://github.com/giovannicoppola/paperpAlfred README).

### 4.2 JSON export: confirmed layout
Sample `samples/paperpile-library.json` (public sample https://github.com/giovannicoppola/paperpAlfred/blob/d180f05dcf2765f8e2a3b3b086a86fd5bb18b29a/source/demo_library.json, 24 records, copied unchanged; provenance in `samples/paperpile-library.json.source.txt`). All keys below CONFIRMED (sample paperpile-library.json) unless marked.
- Top level: one JSON array of reference objects (no wrapper object, no folder/label table at the top level).
- Identity: `_id` (UUID), `sha1`, `dup_sha1`, `citekey` (e.g. `Ferlazzo2012-mw`), `pubtype` (`PP_ARTICLE` in all 24), `kind` (`Research Article`, `Review`, `Commentary`, `News`), `owner` (account id), `created` / `updated` (epoch seconds as floats), `_date` (epoch seconds), `imported`, `autocompleted`, `incomplete`, `pdf_restricted`, `id_list` (`doi:`, `pmid:`, `pmc:`, `url:`, `sha1:` strings), `count_index` (`["PP_ARTICLE","HAS_PDF"]`).
- Metadata: `title`, `abstract` (16 of 24), `journal`, `journalfull`, `_journal`, `volume`, `issue`, `pages`, `doi`, `issn`, `pmid`, `pmc`, `pii`, `language`, `affiliation`, `publisher` (4 of 24), `url` (array of strings), `keywords` (a single string, items separated by `; `, e.g. `academic systems; gender imbalance; isonomy; nepotism`; only 2 of 24 have it), `note` (a string, e.g. `doi: 10.1056/NEJMra1816604`, 2 of 24), `accessed` (2 of 24).
- Authors: `author` = array of `{"initials","first","formatted","_id","last"}`; also `_first_author` / `_last_author` as upper-case display strings (`FERLAZZO F`).
- Date: `published` = `{"year":"2012","month":"8","day":"24"}`, all values STRINGS; month/day may be absent (a record can have `published` with only `year`; seen in the public synthetic file https://github.com/scrim-network/pubStats/blob/51824b52cf421efde2f85ce841eceb8a71809b22/pubstats/data/paperpileExample.json, which is Faker-generated and NOT a real export, so only its key names are used: `publisher`, `author` ({last, first}), `title`, `journal`, `journalfull`, `labelsNamed`, `published` ({year})).
- Labels: `labels` = array of label UUIDs, `labelsNamed` = array of label names in the same order (`["interesting","apoe","VEGFA"]` for three UUIDs). A record without labels has `[]`. Label names are flat strings (no hierarchy seen; the label tree is not in the file).
- Folders: `folders` = array of folder UUIDs, `foldersNamed` = array of folder NAMES (`["_Tsundoku"]`, 2 of 24 records; 22 have `[]`). `foldersNamed` holds the leaf name only in this sample; whether a nested folder is written as a `/`-joined path or as its leaf is UNCONFIRMED (one importer, https://github.com/javarhol/paperpile-zotero/blob/5377a6d84545f8bdffc73fdbcae1784342407a66/src/paperpile_to_zotero/paperpile/parser.py, splits `foldersNamed` on `/`; that is the importer's assumption, not a sample). The folder tree (parent/child, ids) is not in the file; folder UUIDs have no names table. `shared_folders` = array (empty here).
- Drive-related: `subfolders` = array of Drive-relative folder paths for the record, `["All Papers/F"]` (first letter of the first author's last name under `All Papers`); every one of the 24 records matches its first attachment's `subfolders`.
- Trash: `trashed` is present on 3 of 24 records with value `0` (integer; other records omit it). Trashed value for a trashed item: UNCONFIRMED (no sample).
- Attachments: `attachments` = array (23 records have 1, one has 2; a reference without a PDF yields an empty array per the paperpAlfred changelog, https://github.com/giovannicoppola/paperpAlfred/blob/d180f05dcf2765f8e2a3b3b086a86fd5bb18b29a/README.md, CONFIRMED docs). Each attachment object: `_id`, `pub_id` (the reference `_id`), `article_pdf` (`1` main PDF, `0` supplementary), `filename` (the Drive file name), `source_filename` (the original name, `[article_pdf].pdf` for the main PDF, `pnas.1703513114.sapp.pdf` for a supplement), `mimeType` (`application/pdf` in all 25), `filesize`, `md5`, `md5s`, `s3_md5`, `s3_fingerprint`, `gdrive_id` (Google Drive file id), `gdrive_needs_sync`, `hasUpdates`, `pub_trashed`, `subfolders` (`["All Papers/G"]`), `owner`, `created`, `updated`.
- PDF file names in the Drive folder (`filename`): main PDF `Ferlazzo and Sdoia 2012 - Measuring nepotism through shared last names - are we really moving from opinions to facts.pdf`; two authors joined with " and ", three or more as `<First author> et al. <year>` (`Rascovsky et al. 2009 - ...`); `Author year - Title.pdf`; the title has `:` replaced by ` - `; supplement `Grilli and Allesina 2017 - pnas.1703513114.sapp.pdf` = `<Author year> - <source_filename>`. Unicode and apostrophes are kept (`Lenin's (1870–1924) malady`), `,` kept. CONFIRMED (sample paperpile-library.json).

### 4.3 BibTeX export: confirmed layout
Sample `samples/paperpile-bibtex-excerpt.bib` (public samples https://github.com/reusabledata/reusabledata/blob/d9ba0f4eb1af5877f797abde9ee32d0a971873b5/docs/Paperpile%20-%20Sep%2012%20BibTeX%20Export.bib and, for the last entry, https://github.com/kmiddleton/MiddletonLab/blob/8781f3d88281198346a5e18223e938d5890f6138/Paperpile.bib; both `Generated by Paperpile`, entries unchanged).
- Two header lines `% Generated by Paperpile. Check out http://paperpile.com for more information.` and `% BibTeX export options can be customized via Settings -> BibTeX.` (https for paperpile.com in the newer file). CONFIRMED (sample paperpile-bibtex-excerpt.bib)
- Entries: upper-case type `@ARTICLE{Williams2012-qw,`, `@MISC{...`; also `@INCOLLECTION`, `@INPROCEEDINGS`, `@PHDTHESIS`, `@UNPUBLISHED`, `@TECHREPORT` in the full public files (counts in https://github.com/kmiddleton/MiddletonLab/blob/8781f3d88281198346a5e18223e938d5890f6138/Paperpile.bib and https://github.com/hammerlab/t-cell-data/blob/30fa221ea8e08530319ab43fe01ff81d3ec80b09/paperpile.bib; CONFIRMED docs of those files, not copied). Key = `<Author><year>-<2 letters>`; no author gives `noauthor_undated-cq`.
- Two-space indent, fields padded so the `=` aligns, values in double quotes `"..."` (numbers bare: `volume = 8,`, `year = 2012,`), long values wrapped and continued under the opening quote, `month = "27~" # sep` (day + `~` concatenated with the month macro). Fields seen: `title`, `author` (`Last, First and Last, First`), `affiliation`, `abstract`, `journal`, `volume`, `number`, `pages`, `month`, `year`, `url`, `language`, `issn`, `pmid`, `doi`, `pmc`, `howpublished`, `note` (`"Accessed: 2017-9-12"`), `keywords` (`"CV/Other presentations"`, `"T cell identity review"`; separators between several keywords: `;` seen in `"Data management; Data sharing; Open data; Reproducibility; ..."` in the first public file), `original_id` (a UUID, only some entries). CONFIRMED (sample paperpile-bibtex-excerpt.bib; `;` separator CONFIRMED docs of the source file, not copied entries).
- `file`, `groups`, folders and labels: no entry in the three public files carries a `file` field or a folder/label field (counted `file =`: 0 in all three). So the BibTeX export has NO attachment link and NO folder membership. `keywords` appear on entries but the public files do not say whether they are Paperpile labels, folders or publisher keywords (the values like `CV/Other presentations` look like a folder path or label, UNCONFIRMED which). The BibTeX help page lists only the option "Included fields for export" (all or standard fields) and the classic-vs-BibLaTeX choice, and does not mention keywords, labels, folders or files (https://d36wwddjd21ld7.cloudfront.net/h/customize-bibtex-output/, CONFIRMED docs).

### 4.4 RIS export
- NO public Paperpile RIS sample file was found (GitHub code search for Paperpile RIS exports and web search returned none), so there is no `samples/paperpile-*.ris`; the RIS layout below is user reports only. Status: missing.
- User reports: a `L1  - ...` line carries the PDF path; "L1 - All" appears as a placeholder to replace; a PDF in several Paperpile folders yields comma-separated paths with the filename only on the last item (https://forums.zotero.org/discussion/comment/381515, UNCONFIRMED: report, not a file). RIS imported into Zotero gives a tag with the Paperpile folder name, so folders/labels reach the RIS in some form (https://forums.zotero.org/discussion/105658/importing-ris-file-from-paperpile/p1 and https://maria-antoniak.github.io/2023/04/11/paperpile-to-zotero.html, user reports; which RIS tag carries them: UNCONFIRMED, probably `KW`).
- A user's export-folder layout: `Paperpile - Apr 10 RIS Export.ris` placed next to the downloaded `All Papers/` folder, with sub-folders `A`, `B`, `C` ... (https://maria-antoniak.github.io/2023/04/11/paperpile-to-zotero.html, user guide). Export file names seen: `Paperpile - <Mon dd> BibTeX Export.bib`, `Paperpile - <Mon dd> RIS Export.ris` (names of public files, e.g. the reusabledata sample above).

### 4.5 Google Drive folder
- "Your synced files appear in a Paperpile folder in your Google Drive." By default "Files are arranged in folders by the first letter of the first author's last name." Main PDFs are renamed "Author year - Title"; supplementary files "keep their original filename with an 'Author year' prefix". Settings > General > "Set file and folder name pattern…". Source: https://d36wwddjd21ld7.cloudfront.net/h/sync-google-drive/ (CONFIRMED docs).
- Pattern variables and "Organize files by" options: Author (folders by first author), Folder (mirror the Paperpile folder structure), Journal, Year; "All files are prefixed with the author and year" (example "Crow and Kimura 1970"); the main PDF is renamed using the title; custom patterns have `[filename]` = original filename of a supplementary file. A "Paperpile > All Papers tree with Genomics, Methods and Other subfolders" appears only in an image description. Source: https://d36wwddjd21ld7.cloudfront.net/h/customize-file-folder-names/ (CONFIRMED docs).
- Real layout (default pattern): `Paperpile/All Papers/<first letter>/<Author year - Title>.pdf`, shown by the JSON sample's `subfolders: ["All Papers/F"]` and attachment `filename` values (CONFIRMED sample paperpile-library.json), consistent with the user's `All Papers/A, B, C` listing above. With "Organize by Folder" the Paperpile folder path replaces the letter (docs; no sample of such a layout, UNCONFIRMED in practice). A PDF in several Paperpile folders is placed in each (one user's report, https://maria-antoniak.github.io/2023/04/11/paperpile-to-zotero.html: "each file could exist in multiple locations", UNCONFIRMED).
- Folder listing sample: none from a real Drive. The names above come from the JSON sample, not from a Drive listing; `gdrive_id` is the Drive file id.
- Workaround that keeps PDF paths valid in Zotero: download the Paperpile Drive folder, put the exported RIS/BibTeX inside it, import with link-in-place or copy files (https://forums.zotero.org/discussion/comment/267202/ and https://forums.zotero.org/discussion/comment/381515; one user reports all PDFs landing in a single flat folder).

### 4.6 Annotations
- A library guide says comments added in the viewer "are then saved in the PDF" (https://libguides.wmich.edu/paperpile/annotate); Paperpile's FAQ says annotations from external viewers "are not visible on our servers" (https://d36wwddjd21ld7.cloudfront.net/h/faqs/). Whether Paperpile's own highlights are stored as standard /Annots in the Drive PDF: UNCONFIRMED.

### 4.7 Sources (section 4)
- Public samples copied: https://github.com/giovannicoppola/paperpAlfred/blob/d180f05dcf2765f8e2a3b3b086a86fd5bb18b29a/source/demo_library.json; https://github.com/reusabledata/reusabledata/blob/d9ba0f4eb1af5877f797abde9ee32d0a971873b5/docs/Paperpile%20-%20Sep%2012%20BibTeX%20Export.bib; https://github.com/kmiddleton/MiddletonLab/blob/8781f3d88281198346a5e18223e938d5890f6138/Paperpile.bib.
- Docs/pages: https://d36wwddjd21ld7.cloudfront.net/h/export-library-data/; https://d36wwddjd21ld7.cloudfront.net/h/customize-bibtex-output/; https://d36wwddjd21ld7.cloudfront.net/h/sync-google-drive/; https://d36wwddjd21ld7.cloudfront.net/h/customize-file-folder-names/.
- Still missing: a Paperpile RIS export (nobody on the project has an account; no public file). 7.2's Paperpile RIS adapter has no fixture and is limited to the facts in 4.4.

## 5. EndNote (low priority)
- Library = `<name>.enl` plus `<name>.Data/` folder (contains `PDF/` and possibly `sdb/`). Sources: https://guides.libs.uga.edu/myendnote/transfer, https://forums.zotero.org/discussion/comment/411627 (user reports). Compressed package `.enlx` per EndNote docs: https://docs.endnote.com/docs/endnote/2025/v1/macos/en/content/appendices/important_filestobackup.htm
- Zotero's guidance: export XML (not RIS) into the library's `.Data` folder (not a subfolder); Zotero resolves attachments relative to where the XML file is saved. Unsupported fields become child notes tagged `_EndnoteXML import`. RIS keeps EndNote record IDs (needs config `RIS.import.keepID`) but loses italic/bold. Source: https://www.zotero.org/support/kb/endnote_import
- The exact XML attachment element (`<related-urls><url>` with `internal-pdf://`): UNCONFIRMED.

## 6. RIS
Sources: https://en.wikipedia.org/wiki/RIS_(file_format) and Zotero's RIS translator https://raw.githubusercontent.com/zotero/translators/master/RIS.js (fieldMap lines 207-503).
- Line syntax: `TAG  - value` (two letters, two spaces, hyphen, space); records start with `TY  - ` and end with `ER  - `; CRLF per spec, LF common. Repeatable: AU, KW, UR (and A1, N1, L1-L4 in practice).
- TY values (Zotero export map, lines 88-125): book BOOK, bookSection CHAP, conferencePaper CONF, journalArticle JOUR, report RPRT, thesis THES, webpage ELEC; default export type GEN (imported as journalArticle). Other spec codes: CPAPER, MGZN, NEWS, PAT, MPCT, EBOOK, ECHAP, EJOUR.
- Authors AU or A1 ("Last, First[, Suffix]"). Titles TI or T1 (primary); T2 = journal/book/series title (Zotero maps T2 per item type, default `backupPublicationTitle`). Journal: JO (maps to publicationTitle in Zotero), JF full name, JA abbreviation. Dates: DA (full date, YYYY/MM/DD/other), PY (year; Y1 is the old-spec synonym).
- VL volume, IS issue, SP start page, EP end page (Zotero joins into `pages`), DO or DI DOI, UR URL, AB or N2 abstract, KW keyword (one per line), N1 notes, SN ISSN/ISBN, PB publisher, CY place, LA language, ID reference id (Zotero ignores unless `RIS.import.keepID`).
- File links in Zotero's translator: L1 = PDF attachment, L2 = HTML/full-text link, L4 = other file; Wikipedia describes L1-L4 as file attachments / full-text link / related records / figures. Zotero resolves L1 paths against the import file's directory like other attachments.
- Encoding: spec is ASCII-oriented with 255-char field limits; use UTF-8 with BOM-less text in practice (UNCONFIRMED that Zotero requires UTF-8; it detects charset).
- Zotero RIS import options mentioned: `RIS.import.keepID`, `RIS.import.ignoreUnknown` (endnote_import page above).

## 7. CSL-JSON
Source: https://raw.githubusercontent.com/citation-style-language/schema/master/schemas/input/csl-data.json
- Array of items. Required: `id`, `type`. `type` enum: article, article-journal, article-magazine, article-newspaper, bill, book, broadcast, chapter, classic, collection, dataset, document, entry, entry-dictionary, entry-encyclopedia, event, figure, graphic, hearing, interview, legal_case, legislation, manuscript, map, motion_picture, musical_score, pamphlet, paper-conference, patent, performance, periodical, personal_communication, post, post-weblog, regulation, report, review, review-book, software, song, speech, standard, thesis, treaty, webpage.
- Names: `author` (also `editor`, ...) = array of `{family, given}` or `{literal}`.
- Dates: `issued` = `{"date-parts": [[2013, 1, 1]]}` (1-3 number/string parts), or `raw` / `literal`. `date-parts` may hold strings (Zotero's own test export emits `"2013"` as a string).
- Strings: `title`, `container-title`, `publisher`, `DOI`, `URL`, `abstract`, `keyword`, `ISBN`, `ISSN`, `note`; `volume`, `issue`, `page` are string or number.
- Type mapping to BibTeX (conventional, partly from Zotero BibTeX map in 2.2): article-journal -> article; book -> book; chapter -> incollection; paper-conference -> inproceedings; thesis -> phdthesis/mastersthesis; report -> techreport; manuscript -> unpublished; webpage/post/etc. -> misc. The CSL-to-BibTeX mapping is not given in the schema (it is a convention): UNCONFIRMED as an official table.
- Zotero's own CSL-JSON test fixture shows `"id": "http://zotero.org/users/<n>/items/<KEY>"`, `collection-title`, `publisher-place`, `number-of-pages`, `language`. Source: https://raw.githubusercontent.com/zotero/translators/master/CSL%20JSON.js (test input).
- No standard place for file paths, collections or annotations; `note` is a free string.

## 8. Best fidelity INTO Zotero (export side)

Ranking (evidence-based, from sections 2, 3 and 6):

| Format | PDFs | Tags | Collection hierarchy | Notes | Annotations |
|---|---|---|---|---|---|
| Zotero RDF + files folder | yes (`z:path` -> `files/<id>/name`, relative to import file) | yes (`dc:subject`) | yes (nested `z:Collection`, `dcterms:hasPart`) | yes (`bib:Memo`, HTML) | no (only if embedded into PDF as /Annots) |
| BibTeX with `file` (+ JabRef `groupstree` comment) | yes (relative paths resolve against .bib dir) | yes (`keywords`) | only via JabRef groupstree (UNCONFIRMED in practice) | yes (`annote`, `comment`) | no |
| RIS with `L1` | yes (L1, relative to import file) | yes (KW) | no | yes (N1) | no |
| CSL-JSON | no | UNCONFIRMED | no | `note` -> Extra | no |
| Zotero SQLite direct (read) | yes | yes | yes | yes | yes (DB-native) |

- For a tool that WRITES a package for Zotero: Zotero RDF with `files/<n>/<name>` is the only format with nested collections, notes, tags and relative file links. Writing a valid Zotero RDF is more work than BibTeX (RDF/XML with `bib:`, `z:`, `dc:`, `dcterms:`, `link:` namespaces, as read in ZRDF.js); a conservative alternative is BibTeX/RIS plus a sidecar for collections.
- Annotations: put them into the exported PDF as standard PDF /Annots (Highlight, Underline, Text) so Zotero 7 shows them as read-only external annotations and lets the user run "Import Annotations…" (which converts them to DB annotations and strips them from the PDF). Source: https://www.zotero.org/support/kb/annotations_in_database. This is the only supported route; Zotero has no import path for annotation JSON (UNCONFIRMED: no public API for programmatic annotation creation; a forum feature request exists, https://forums.zotero.org/discussion/132273/feature-request-expose-api-for-programmatic-pdf-annotation-creation-highlights-notes).
- Embedded /Annots coordinates are standard PDF user space, bottom-left origin: the same as Zotero's `position.rects`, so no flip is needed when converting between the two.
- Practical import steps Zotero users follow: File -> Import -> "A file…", keep the file next to/inside the `files/` folder, tick "Place imported collections and items into new collection" and "Copy files to the Zotero storage folder" (guide: https://maria-antoniak.github.io/2023/04/11/paperpile-to-zotero.html, user guide).

## 9. Design-relevant notes (inference, not sourced)
- Reading Zotero: copy-then-open-read-only; branch on `version.userdata`; join `itemData`/`fieldsCombined`/`itemDataValues`; exclude `deletedItems`; filter `libraryID=1`; skip `itemTypes` note/attachment/annotation when listing top-level items; resolve `storage:` and `attachments:` paths.
- Writing for Zotero: PDF with standard /Annots + RDF or BibTeX/RIS with relative `files/…` paths.
- Mendeley/Paperpile/EndNote: PDFs and folders must be gathered separately from the metadata export (Mendeley MRM export has no PDFs; Paperpile export has no PDFs; EndNote XML needs to be saved in the `.Data` folder).
