# Log: chrome-store-review

<!-- Append-only. One line per finished step or session: `- <YYYY-MM-DD HH:MM> — <step id> <what was done, any deviation>`. Add lines with `>>`; never read the file whole. A closed session adds one line with the peak context of the main thread and of the largest subagent. -->

## 2026-12-06 scouting
- Scouts: research/hostAccess.brief.yaml (network and tab access, remote code: none), research/manifest.brief.yaml (content script, build, permission UI).
- User decisions: optional all-sites access granted on first use; Chrome first, Firefox later. Privacy contact pending (default GitHub issues).
- Session 1 specs not written yet: the planning thread ran out of context budget. Next thread fills them from the briefs.
- Privacy policy: the user wrote website/privacy.html (https://labshelf.org/privacy). Checked by keyword against the briefs: only Google Books (www.googleapis.com) is missing.

## 2026-12-06 specs
- 2026-12-06 17:34 — specs written by hand: plan from-brief refused both briefs (not valid brief/v1: bare line numbers, extra why keys in callers). Session 1: site-access-core (contract, opus), site-access-find (behaviour, opus), site-access-ui (behaviour, opus). The UI outline split in three (find state, popup and library Allow, Settings and AI origin), so a new session 2 (depends on 1) holds site-access-settings (behaviour, opus) and store-docs (task, sonnet, last package, also runs A7). Owns widened to the library Find PDF path (core libraryUi copy.ts, flows/pdfFlows.ts, protocol/messages.ts; browser libraryUi/host/handlers.ts, libraryPage.ts) and platform/messages.ts. Lint clean apart from the 6 hidden tests the tester writes next.

## 2026-12-06 session 1 run: follow-ups for session 2
- Scholar content script: a needs-site-access miss shows the "Allow access to publisher sites" title with no way to allow (content scripts cannot request permissions). Point it to the Settings card (message the background to open the options page) or change the copy.
- Popup showExisting (paper already saved without PDF): a find that needs site access says "No PDF on this page either" with no Allow.
- Library detail pane "Ask the author" (core/src/libraryUi/dom/detailPane/detailPaneActions.ts) does not ask for Allow first; it shows "Nothing was sent…".
- background/handlers.ts afterSave drops the CopyRequestReply (unreachable from popup and library now, still a silent drop for other callers).
- Docs: library UI host contract should list LibraryUiOptions.requestSiteAccess; documents/code.md should name platform/siteAccess.ts, background/searchScripts.ts, capture/siteGate.ts; PdfMiss.needsSiteAccess in the library UI protocol contract.
- GOOGLE_COUNTRY_DOMAINS in background/searchScripts.ts was written from memory of www.google.com/supported_domains; check it against the live list.
- A hook strips `export` from exports only tests use; mark them `/** @public ... */`.
- 2026-12-06 18:11 — session 1 done: site-access-core, site-access-find, site-access-ui (gate failure accepted: Pre-existing failures outside the session's files: browser libraryPage.test.ts (document is not defined, also at HEAD), core libraryUi/prefs.test.ts, browser collab/comments.test.ts and editorArea/workspaceTabHooks.test.ts all fail at HEAD with the session stashed; vscode (1) and terminal (0 tests) not touched by the session. Session tests: 258 browser + 66 core pass.) (left outside owns: packages/core/src/libraryUi/dom/mountLibraryUi.ts, packages/core/src/libraryUi/dom/uiContext.ts)
