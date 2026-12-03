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

## 3. Mendeley

### 3.1 Mendeley Reference Manager (current)
- Export formats: BibTeX (.bib), RIS, EndNote XML (.xml), and in MRM also Microsoft Word (.xml). "PDFs are referenced, but not directly exported." Source: https://www.elsevier.support/mendeley/answer/how-can-i-export-my-library
- An older Elsevier page (updated 2019-04-08, may be out of date): "This export does not currently include your PDFs and annotations". Source: https://www.elsevier.support/mendeley/answer/can-i-export-my-references-from-the-mendeley-reference-manager
- PDFs with annotations: export per file from the PDF viewer / file menu ("Export PDF with Annotations"); annotations are stored in Mendeley's account/database, not in the PDF. Sources: https://www.elsevier.support/mendeley/answer/how-do-i-export-pdf-files-and-annotations-from-mrm (title only; steps via search summary), and the search summary of Mendeley guides. Details beyond that UNCONFIRMED.
- Folders and tags in exports: the Elsevier pages do not mention them. Zotero forum users report "neither .bib or .ris support Collections/Folders" (https://forums.zotero.org/discussion/comment/140211/); a community project (Mentex) reads a `mendeley-groups` BibTeX field, so some Mendeley BibTeX export carries folder membership: UNCONFIRMED which version and format.

### 3.2 Mendeley Desktop (legacy, discontinued)
- BibTeX file field: `file = {:C$\backslash$:/Users/somewhere/AppData/Local/Mendeley Ltd./Mendeley Desktop/Downloaded/test.pdf:pdf}` i.e. empty title, then path (with `$\backslash$` escaping), then type `pdf`; multiple records separated by `;`; example with trailing `;::` seen as `file = {:Users/x/Adams\_Huaynaputina.pdf:pdf;::}`. Source: Zotero BibTeX translator tests, https://raw.githubusercontent.com/zotero/translators/master/BibTeX.js (test inputs "mendeleyFilePaths1/2" and the Adams2001 record), and the import code that un-escapes `$\backslash$` and `\~{}`.
- `mendeley-tags` and `mendeley-groups` custom BibTeX fields exist in the wild (JabRef thread https://discourse.jabref.org/t/custom-export-file-with-mendeley-tags/2112 for `mendeley-tags`; Mentex project for `mendeley-groups`). Exact semantics UNCONFIRMED.
- Local sqlite: `<email>@www.mendeley.com.sqlite`; Windows `%LOCALAPPDATA%\Mendeley Ltd.\Mendeley Desktop\`, macOS `~/Library/Application Support/Mendeley Desktop/`, Linux `~/.local/share/data/Mendeley Ltd./Mendeley Desktop/`. Source: https://www.zotero.org/support/kb/mendeley_local_import
- Newer Desktop versions (after 1.18) encrypt the DB, which blocks reading it; Zotero's guide asks users to install 1.18 (installers no longer offered by Elsevier). Same source.
- Zotero main now contains a decryptor for the encrypted Desktop DB: header comment "Mendeley encrypts the local library with the SQLite Encryption Extension ... The 256-bit key is a constant compiled into Mendeley Desktop ... XOR-folded with the account's profile UUID, which is the database filename stem. Pages are encrypted with AES-256-OFB". Source: https://raw.githubusercontent.com/zotero/zotero/main/chrome/content/zotero/import/mendeley/mendeleyDecrypt.mjs (whether in a released Zotero: UNCONFIRMED).
- Tables read by Zotero's importer: Documents, DocumentContributors, DocumentUrls, DocumentTags, DocumentKeywords, Folders, DocumentFolders, DocumentFiles, FileHighlights + FileHighlightRects, FileNotes, Groups, Profiles. Source: https://raw.githubusercontent.com/zotero/zotero/main/chrome/content/zotero/import/mendeley/mendeleyImport.mjs.

### 3.3 Zotero "Import from Mendeley" (what it reveals)
- Online import ("Mendeley Reference Manager (online import)") logs into the user's Mendeley account and pulls "all data, including the full folder structure"; files only if synced to Mendeley's servers; Mendeley Reference Manager is "essentially a wrapper around the website"; group libraries not importable directly; unsupported fields go into Extra; the page says full local export is no longer possible. Source: https://www.zotero.org/support/kb/mendeley_import
- Implementation uses the Mendeley web API `https://api.mendeley.com` with an OAuth/direct-password token flow (client id `6`, a Desktop-1.18 user agent), media types `application/vnd.mendeley-folder.1+json`, `vnd.mendeley-document-with-files-list+json`, `vnd.mendeley-annotation.1+json`, `vnd.mendeley-group-list+json`. Source: https://raw.githubusercontent.com/zotero/zotero/main/chrome/content/zotero/import/mendeley/mendeleyAPIUtils.js and mendeleyImport.mjs.
- Mendeley annotation model (API): types `highlight`, `sticky_note`, `note` (general note, discarded); positions `{page, top_left{x,y}, bottom_right{x,y}}`; color `{r,g,b}`; keyed to document by `filehash`. Zotero converts highlights to rects and sticky notes to note annotations. Source: mendeleyImport.mjs `_getDocumentAnnotationsAPI`.
- Citations: Zotero can relink Mendeley Desktop citations (6.0.19+); Mendeley Cite citations cannot be read. Source: mendeley_import page above.

## 4. Paperpile
- Export scope: "a folder, a label, selected references, or your complete Paperpile library"; formats BibTeX, RIS, CSV, JSON. JSON contains "all user-editable metadata, attachments, folders, and labels" and "can't be re-imported into Paperpile". Source: https://d36wwddjd21ld7.cloudfront.net/h/export-library-data/ (Paperpile help mirror)
- "PDFs are not included in your library data export." Get PDFs via bulk download or Google Drive sync. Same source.
- BibTeX options: classic BibTeX vs BibLaTeX; per-field include list; "all fields or only standard fields" (Settings > LaTeX and BibTeX). Source: https://d36wwddjd21ld7.cloudfront.net/h/customize-bibtex-output/. Does it emit a `file` field: UNCONFIRMED (help pages silent).
- RIS: users report a `L1  - ...` file path line; "L1 - All" appears as placeholder to replace; a PDF in several Paperpile folders yields comma-separated paths with the filename only on the last item. Source (user reports): https://forums.zotero.org/discussion/comment/381515
- Labels and folders in RIS/BibTeX/CSV: UNCONFIRMED. A user report says folders arrive as Zotero tags after RIS import and are not preserved as collections: https://maria-antoniak.github.io/2023/04/11/paperpile-to-zotero.html
- Google Drive sync: one Paperpile folder in Drive (location cannot be changed); files "arranged in folders by the first letter of the first author's last name"; main PDFs named "Author year - Title". Source: https://d36wwddjd21ld7.cloudfront.net/h/sync-google-drive/. A university guide adds the `All Papers` name and alphabetical folders (older, third-party): https://libguides.wmich.edu/paperpile/addPDFs (not fetched; from search summary).
- Organize-by options (Settings > General "File and folder names"): author, folder (mirrors Paperpile folder hierarchy), journal, year (from search summary of Paperpile help; direct page https://d36wwddjd21ld7.cloudfront.net/h/customize-file-folder-names/ not fetched, UNCONFIRMED).
- Workaround that keeps PDF paths valid in Zotero: download the Paperpile Drive folder, put the exported RIS/BibTeX inside it, import with link-in-place or copy files. Sources: https://forums.zotero.org/discussion/comment/267202/ and https://forums.zotero.org/discussion/comment/381515 (one user reports all PDFs landing in a single flat folder).
- Annotations: a library guide says comments added in the viewer "are then saved in the PDF" (https://libguides.wmich.edu/paperpile/annotate); Paperpile's FAQ says annotations from external viewers "are not visible on our servers" (https://d36wwddjd21ld7.cloudfront.net/h/faqs/). Whether Paperpile's own highlights are stored as standard /Annots in the Drive PDF: UNCONFIRMED.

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
