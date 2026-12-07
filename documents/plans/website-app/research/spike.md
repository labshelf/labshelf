# Spike: decisions (session 1)

Measured on macOS 27.0.1 with Chrome 158.0.8127.108 and Firefox Developer Edition 162.0b5. Details and evidence: [spike-helper.md](spike-helper.md), [spike-site.md](spike-site.md), [spike-web.md](spike-web.md) (web sources). Windows and Linux were not measured.

## Decisions

| Question | Decision |
|---|---|
| Loopback from https://labshelf.org (helper a) | Works in Chrome and Firefox, behind Local Network Access: Chrome's `loopback-network` permission ("Apps on device"), Firefox's own loopback prompt (153+, WebSocket 154+). A denied or blocked socket fails at once (`net::ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS`); an unanswered prompt keeps the socket pending. The page never times out a pending probe, and the pairing UI explains the "apps on this device" prompt and how to re-allow it in site settings. No stop condition was hit. |
| Origin and Host (helper b) | Both browsers send `Origin: https://labshelf.org` and `Host: 127.0.0.1:<port>`. `localhost` works but is 220-400 ms slower in Firefox; the site uses `127.0.0.1`, and the server accepts both. A wrong Origin or a foreign Host (DNS rebinding) gets a 403. |
| Native confirm dialog (helper c) | osascript, PowerShell and zenity block. Give-up or timeout (`gave up:true`) and a missing tool count as a refusal. |
| labshelf:// launch (helper d) | macOS needs an `.app` bundle with `CFBundleURLTypes` (a bare binary fails with -10814). The URL arrives as an Apple Event, not argv, so the link only starts the Helper and carries no data. Windows uses `HKCU\Software\Classes\labshelf`, Linux an x-scheme-handler `.desktop` (not measured). After a launch the page polls only the fixed port, about every 1 s for up to 30 s, because Chrome throttles repeated failures. |
| Login item (helper e) | LaunchAgent plist with RunAtLoad (not SMAppService, which needs a signed bundle and approval), HKCU Run value, `~/.config/autostart` `.desktop`. |
| Port (helper f) | 27183, fallback 27184-27190, bound to 127.0.0.1 only. The page probes in order (refused ports fail at once, so the user sees at most one prompt) and takes the first that answers `siteHelloReply`. |
| Native messaging (helper g) | D7 holds: the library bridge and the Helper native port go away with the extension-hosted app (D5 already drops the bridge location). |
| Pairing secret | 32 random bytes, base64url without padding (43 chars). Only its SHA-256 is stored. Message names stay those of session 2 (`siteHello`, `siteHelloReply`, `pairRequest`, `pairResult`, `siteAuth`, `siteAuthResult`, `unpair`) because `hello` and `auth` already exist in the extension protocol. Auth failure closes with code 4401. |
| Capture bridge (site a) | D8 holds. Captures are always written to the extension's IndexedDB inbox first and deleted only when the site acknowledges them; the site skips capture ids it already has. The background finds app tabs from the tab ids registered on the site's handshake (kept in `storage.session`), not `tabs.query({url})`, which returned 0. The offscreen iframe is rejected (Chrome only, needs frame-ancestors, a second writer). |
| Badge index (site b) | Push the whole index, debounced and versioned, with 64-bit hashed keys (5,000 papers: 162 KB, 24-34 ms). No diffs. |
| Folder permission (site c) | After a restart without the persistent grant, readwrite is `prompt` and listing throws `NotAllowedError`. Re-granting needs a user gesture, so the gate shows a "Reopen folder" button. "Allow on every visit" and the installed PWA are to be confirmed by hand. |
| OPFS trial (site d) | OPFS works in both browsers (`createWritable` on the main thread, quota about 10 GiB). Call `persist()` when the trial starts; the banner warns either way. After a move, remove the empty trial folders. Eviction removes the whole origin's storage (not observed). |
| moveToFolder (site e) | Reused as is: it moved papers between in-memory file systems in Node, Chrome and Firefox, including the conflict, retry and half-finished cases. |

## Plan revisions

- plan.yaml D6: port 27183 + 27184-27190, 127.0.0.1, LNA prompt; D8: ack-based inbox, tab registry, hashed index.
- sessions/2.yaml 2.1: default port 27183 / 27184-27190 (acceptance examples follow); close code 4401; 2.2: give-up/timeout is a refusal.
- sessions/4.yaml 4.1: macOS URL handler is an `.app` bundle with CFBundleURLTypes wrapping the binary; the URL carries no data.
- sessions/7.yaml 7.1/7.2: client probes 127.0.0.1 without a timeout on a pending socket; pairing copy explains the browser's "apps on this device" prompt; the trial store removes empty folders after a move; "Reopen folder" gesture when permission is `prompt`.
- sessions/8.yaml 8.2: ack-based inbox, tab registry on handshake, capture-id dedupe, hashed index.

## To confirm by hand

The Chrome prompt wording and whether a denial is remembered; "Allow on every visit" across restarts, in a tab and in an installed PWA; the browser's "open external app" dialog for labshelf://; the LaunchAgent after install; all Windows and Linux mechanisms. Procedures are in spike-helper.md and spike-site.md.
