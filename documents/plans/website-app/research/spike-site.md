# Spike 1.2: the site side (capture bridge, picked-folder permission, OPFS trial and move)

Date: 2026-12-07. Machine: macOS 27.0.1, Apple Silicon.
Browsers: Google Chrome 158.0.8127.108 (headless, `--headless=new`), Firefox Developer Edition 162.0b5 (headless, build 20261202090538).
Node 26.13.0 for the in-memory run.

Everything lives in `documents/plans/website-app/spike/site/` and is throwaway:

| Path | What |
|---|---|
| `ext/` | Unpacked MV3 test extension (one manifest for both browsers): `bg.js` (IndexedDB inbox, delivery, index store), `content.js` (site relay), `capture.html` (stands in for the popup's Save), `offscreen.*` (Chrome iframe probe) |
| `page/` | Static test site served under `/app/`: `app.js` (bridge client, index push, OPFS probe and move, folder-handle storage), `handleFs.js` (core's `LibraryFileSystem` over a `FileSystemDirectoryHandle`), `memoryFs.js` (in-memory `LibraryFileSystem` = fake Helper FS), `worker.js` (sync access handle), `frame.html` (storage probe for the offscreen iframe), `moveToFolder.bundle.js` (esbuild bundle of `packages/core/src/library/moveToFolder.ts`, unchanged) |
| `server.mjs` | `http://localhost:8780` and, with a throwaway self-signed cert, `https://127.0.0.1:8743` reached as `https://labshelf.org` via `--host-resolver-rules` |
| `cdp.mjs`, `chrome-run.mjs` | Chrome driver (CDP); phases `main` and `restart` on the same profile |
| `firefox-run.mjs` | Firefox driver (WebDriver BiDi) |
| `move-node.mjs` | core `moveToFolder` between two in-memory file systems under Node |
| `logs/` | Evidence: `chrome-main.{log,json}`, `chrome-restart.{log,json}`, `firefox.{log,json}`, `move-node.log` |

Nothing was deployed; no staging origin was used. Browser profiles were created under `spike/site/.profiles/` and deleted afterwards.

## How the browsers were driven (worth keeping for later spikes)

- Chrome 158 ignored `--load-extension` even with `--disable-features=DisableLoadExtensionCommandLineSwitch`: only Chrome's own component workers showed up as targets. What worked: launch with `--remote-debugging-pipe --enable-unsafe-extension-debugging` and call `Extensions.loadUnpacked {path}` over the pipe (`cdp.mjs` `launchChromePipe`). The id comes from the path, so a second load after a restart gets the same id and the same extension storage. After a restart the extension's worker was not among the targets, so `chrome-run.mjs restart` loads it again.
- Firefox 162: `webExtension.install {type: "path"}` over BiDi installs the extension temporarily. A fixed `moz-extension` UUID can be set through the `extensions.webextensions.uuids` pref in `user.js`. BiDi refuses to navigate a tab to `moz-extension://` ("not allowed in this context"), so the Firefox run starts captures through a TEST ONLY hook in `bg.js` (`test.capture`, and one `StartupInbox` capture the background makes at its first start while no site tab is open).
- Anything that needs a real user gesture with a visible prompt could not be automated. See (c).

## (a) Capture bridge

Protocol as built (`ext/content.js`, `ext/bg.js`, `page/app.js`):
1. The page posts `{ns:"labshelf", dir:"toExt", type:"hello", nonce}` to `location.origin`. The content script runs only in the top frame of `http://localhost/*` and `https://labshelf.org/app/*`. It accepts only `e.source === window && e.origin === location.origin`, remembers the page's nonce and answers `ready`. From then on it drops any page message that carries another nonce, and every message it sends to the page carries that nonce.
2. On `hello` the background stores the sender's tab id in `storage.session` and returns every inbox item. The page stores each item in its own IndexedDB, skips ids it already has, and acks by id. The background deletes an item only on its ack.
3. A capture is always written to the extension's IndexedDB inbox first and then sent with `tabs.sendMessage` to every remembered app tab. A tab that fails is forgotten.

Observed:

| Check | Chrome 158 | Firefox 162 |
|---|---|---|
| Capture with no site tab open queues in the inbox | yes, `tabsKnown:0, delivered:0`, inbox 2 (`chrome-main.json` a1, a2) | yes, `StartupInbox` (`firefox.log`) |
| Inbox drained on site open, then empty | yes, 2 items `from:"inbox"`, then inbox 0 (a4, a5) | yes, `["StartupInbox (inbox)"]` (a4) |
| Handshake time | 2.3 ms (a3) | about 1 ms (a3) |
| Live capture reaches the open tab and the ack empties the inbox | yes, `Live1 (live)`, inbox 0 (a6 to a8) | yes, `Live1 (live)`, inbox 0 (a6, a7) |
| Worker stopped (`ServiceWorker.stopAllWorkers`), then a capture | the capture woke the worker, `storage.session` still knew the tab: delivered (a9, a10) | n/a (event page) |
| Forged nonce from the page | dropped: `[cs] dropped message with a wrong nonce` (`chrome-main.log`) | same line in `firefox.log` |
| Content script on `https://labshelf.org/app/` (mapped origin, secure context) | matched, handshake 0.6 ms (a14) | not run (no host mapping in Firefox) |
| Content script on `https://labshelf.org/other` | not injected: no `[cs]` line for that tab (a15) | not run |
| MV3 content script host permission | granted at load | granted for the temporary install; see the open point below |

First attempt, kept as a finding: the background used `tabs.query({url: [...]})` to find app tabs. It found 0 tabs while one was open, and the capture stayed in the inbox and was not lost. Content-script matches do not let the extension read tab URLs; that needs the `tabs` permission or `host_permissions`. Registering the tab id on `hello` needs neither, so it replaced `tabs.query`.

Offscreen iframe of the site (Chrome only). `ext/offscreen.js` embeds `http://localhost:8780/app/frame.html` in an offscreen document. The frame saw the localStorage, IndexedDB and OPFS marks the top-level tab had just written, with `hasStorageAccess: true` (a13). So in Chrome 158 the frame was not partitioned, at least while the extension has host access to the site through its content-script match. It works, but:
- Chrome only: Firefox has no `offscreen` API. In Firefox the probe could not even be started, because BiDi blocks `moz-extension://` pages.
- The production site would have to allow `frame-ancestors chrome-extension://<id>`.
- A hidden second copy of the app would write to the library alongside the tab, which brings back the two-writer problem.

Helper writing directly: not prototyped (no Helper in this spike; see `spike-helper.md`). It covers only paired users, so it cannot be the default.

Open point, to confirm by hand on a signed build: Firefox MV3 treats host permissions, content-script matches included, as optional, so the user can withhold them. The temporary install had them. A signed release has to check that the `labshelf.org/app/*` match is granted, and the popup should offer the grant if it is not. Captures still queue in the inbox until then.

## (b) Index push for the "already in your library" badge

The synthetic index holds every DOI, about 30% arXiv ids, and normalised titles of 8 to 15 words (`app.js` `syntheticIndex`). It goes page → content script → background → `storage.local`; the background builds a `Set` to answer lookups.

| | 5,000 papers | 20,000 papers |
|---|---|---|
| Keys | 11,597 | 46,327 |
| JSON | 657 KB (111 KB gzip) | 2.65 MB (411 KB gzip) |
| 64-bit hashed keys (base64) | 162 KB (96 KB gzip) | 649 KB |
| Chrome: page round trip incl. `storage.local.set` | 24 ms (store 9 ms) | 81 ms (store 25 ms) |
| Firefox: round trip | 34 ms (store 16 ms) | not run |
| Chrome lookup in the background (20,000) | load 11 ms + build Set 7 ms, then 0.1 ms per lookup | |

Evidence: `chrome-main.json` b1, b2, b1_badgeLookup; `firefox.json` b1.

Update cost is small enough to push the whole index again after each library change, debounced to about 1 s and versioned. Diffs are not needed at this size. Titles make up most of the bytes. Hashing the keys (64 bits, about 1e-11 collision odds at 46k keys) quarters the size and keeps titles out of extension storage, so ship hashed keys. The payload stays under Chrome's 10 MB `storage.local` limit up to 20k papers, so `unlimitedStorage` is not needed.

## (c) Chrome picked-folder permission across restarts

No CDP route accepts the folder picker or a permission prompt in branded Chrome. What was observed (`chrome-main.json` c1 to c3, `chrome-restart.json` c4):
- A folder dropped through `Input.dispatchDragEvent` gave a real `FileSystemDirectoryHandle` via `getAsFileSystemHandle()`. It was stored in IndexedDB with `read: granted`, `readwrite: prompt`, and its entries could be listed.
- `requestPermission({mode:"readwrite"})` after a CDP mouse click did not settle within 2 s (headless shows no prompt). `showDirectoryPicker()` after a click opened nothing CDP can see: `Page.fileChooserOpened` covers only `<input type=file>`.
- After a full browser restart on the same profile, the handle came back from IndexedDB with `read: prompt`, `readwrite: prompt`, and listing threw `NotAllowedError`. Without a persistent grant the permission does not survive a restart. This matches the `askFolderPermission` comment in `packages/browser/src/storage/pickedDir.ts`.
- Firefox 162 has none of it: `showDirectoryPicker`, `queryPermission`, `requestPermission` and `getAsFileSystemHandle` are all undefined (`firefox.json` d1 `surface`).

Known behaviour, not observed here: since Chrome 122, the restore prompt that `requestPermission` shows for a stored handle offers "Allow on every visit". Choosing it keeps the grant across restarts for that origin, in a tab and in an installed app.

To confirm by hand (Chrome 158, headed, a normal profile, `http://localhost:8780/app/` from `node server.mjs`):
1. Click "Pick folder", choose a folder, allow edit. The page prints `picked {... readwrite: granted}`.
2. Quit Chrome fully, reopen the page, and run `await spike.storedHandleState()` in the console. Expected: `prompt`/`prompt`.
3. Click "Ask readwrite on stored folder". Expected: a restore prompt with "Allow on every visit". Choose it.
4. Quit and reopen again; `storedHandleState()` should report `granted` with no click.
5. Repeat 1 to 4 in the installed app (install icon in the address bar, then open from the Dock). Record whether the restore prompt appears at all in the app window.

## (d) OPFS trial store

| | Chrome 158 | Firefox 162 |
|---|---|---|
| `navigator.storage.estimate().quota` (headless, fresh profile) | 10,737,423,703 B (about 10 GiB) | 10,737,418,240 B (10 GiB) |
| `persisted()` / `persist()` | false / false (no engagement) | false / no answer within 3 s (permission prompt; headless) |
| Main thread `createWritable()` | present and works | present and works |
| Main thread `createSyncAccessHandle` | absent | absent |
| Worker `createSyncAccessHandle()` | works (1 MB write about 1 ms) | works |
| Worker `createWritable` | present | present |
| `FileSystemHandle.prototype.move` | undefined | function |
| `navigator.storageBuckets` | object | undefined |

Evidence: `chrome-main.json` d1, `firefox.json` d1. The 50 MB trial cap is far below either quota. `createWritable()` swaps the file in on `close()`, which meets core's "writeFile is atomic" invariant. A sync access handle writes in place and does not, so the trial store should use `createWritable` on the main thread. No worker is needed.

Copy-then-clear: `page/app.js` `opfsMove` seeds an OPFS `trial/` folder with 4 papers (1 MB PDF each, sidecars, one writing file) and runs core's `moveToFolder` unchanged:

| Target | Chrome | Firefox |
|---|---|---|
| OPFS `picked-standin/` through `HandleFs` (same `FileSystemDirectoryHandle` API as a picked folder) | 4 moved, 0 skipped, 64 ms, source papers left 0 | 4 moved, 70 ms, source left 0 |
| Fake Helper FS (`MemoryFs`) | 4 moved, 36 ms, source left 0 | 4 moved, 30 ms, source left 0 |

Evidence: `chrome-main.json` d2, d3; `firefox.json` d2, d3.

The move into a real picked folder ran only against the stand-in. To confirm by hand after (c) step 1: `await spike.opfsMove("storedHandle")`. A dropped folder had only `read`, so the move needs the readwrite grant from the picker or `requestPermission`.

Seen in both browsers: after the move, the source keeps its empty `papers/trial-n/`, `.research/` and `writing/` folders, because `moveToFolder` deletes files, not folders. Nothing breaks (`countPapers` is 0), but the site should `removeTree` the trial root once `skipped` is empty.

Eviction was not observed. `Storage.clearDataForOrigin` returned "Internal error" for both `file_systems` and `all` (`chrome-restart.json` d5). Known behaviour: best-effort storage is evicted per origin as a whole (OPFS, IndexedDB, the stored folder handle, everything) under disk pressure, least recently used first. A page never sees half an origin. OPFS data did survive a normal restart (`chrome-restart.json` d4: `trial`, `mark.txt` present). So the trial store can vanish as a whole if `persist()` was not granted. The Test mode banner should say so, and the site should call `persist()` when the trial starts. Chrome decides silently from engagement, or grants it for an installed app; Firefox asks.

## (e) Reusing core's `moveToFolder` as is

Yes. `moveToFolder({from, to, logger})` (`packages/core/src/library/moveToFolder.ts`) depends only on the `LibraryFileSystem` port and `ILogger`. esbuild bundles it into 8 KB with no imports left, and the unchanged bundle ran under Node, Chrome and Firefox.

Under Node (`move-node.log`), between two in-memory file systems:
- Clean move.
- Conflict: the paper whose id is taken in the target is skipped and stays in the source.
- Write failure on paper 3: a `MoveToFolderError` with papers 1 and 2 moved, paper 3's partial copy trashed in the target, papers 3 and 4 kept. A retry finishes the move.
- An interrupted earlier move (target already holds identical bytes): the source is cleared.

Gaps the site must cover around it. None needs a change in core:
- The empty source folders (see (d)).
- The trial caps.
- Showing `skipped` papers that stay in the trial store.
- A `LibraryFileSystem` adapter over OPFS and over a picked handle (`page/handleFs.js` is the sketch; the browser package's `IdbFileSystem` and folder adapter are the existing ones).

Its log texts say "browser storage" and "the folder". They are fine for a Helper folder too and are logs, not UI.

## Decisions

- (a) Capture bridge: D8 holds. A content script on `https://labshelf.org/app/*` relays over same-origin `window.postMessage`, using the page-chosen nonce and the origin and source checks; it worked in Chrome 158 and Firefox 162. Two refinements:
  - Every capture is written to the extension's IndexedDB inbox first and deleted only on the site's ack, and the site dedupes by capture id.
  - The background finds app tabs from the tab ids the content script registers on `hello`, kept in `storage.session`, not through `tabs.query` (that needs `tabs` or `host_permissions`).
  - Rejected: the offscreen iframe (Chrome only, needs `frame-ancestors`, a hidden second writer), and Helper-direct writing as the default (paired users only). It can be added later for paired users.
- (b) Index push: D8's compact index holds. Push the whole index (64-bit hashed DOI, arXiv and normalised-title keys, about 160 KB for 5,000 papers) on each library change, debounced and versioned; 5,000 papers cost about 25 to 35 ms end to end. No diff protocol.
- (c) Picked-folder permission: D5 holds for Chromium. Observed: without a persistent grant, readwrite drops to `prompt` after a restart. The site keeps the existing pattern of a stored handle, `queryPermission` on load, and an "Allow access" button that calls `requestPermission` in the click. The help text names "Allow on every visit". The PWA behaviour and the "Allow on every visit" persistence are "to confirm by hand" (procedure above). Firefox has no File System Access API, so Firefox users go to the Helper or the trial store, as D5 says.
- (d) OPFS trial store: D5 holds (OPFS, with IndexedDB as fallback). Both browsers support OPFS `createWritable` on the main thread, so no worker or sync access handle is needed. Quota is not a concern at 50 MB. Copy, verify, then clear into a folder and into a Helper-like FS worked in both. Additions:
  - Call `navigator.storage.persist()` when the trial starts.
  - The Test mode banner warns that the browser may clear the trial store as a whole.
  - Remove the empty trial folders after a complete move.
  - Eviction itself was not observed (the CDP call failed).
- (e) `moveToFolder`: reuse as is, no core change. The site supplies an OPFS `LibraryFileSystem` adapter and a picked-folder or Helper adapter, and adds the cleanup, caps and `skipped` display around it.
