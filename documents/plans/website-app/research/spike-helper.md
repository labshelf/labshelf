# Spike 1.1: the site-to-Helper channel

Measured on 2026-12-07 on macOS 27.0.1 (Apple Silicon), Google Chrome 158.0.8127.108 and Firefox Developer Edition 162.0
(162.0b5), Node 26.13.0. No Windows or Linux machine was available: those rows give the documented mechanism and are marked
**not measured, to confirm by hand**.

Prototype: `documents/plans/website-app/spike/helper/` (throwaway, never imported).

| File | What it is |
|---|---|
| `helper.mjs` | Loopback WebSocket "Helper": fixed port 27183 with fallback 27184-27190, Origin allow-list, Host check, `hello` / `pairRequest` / `auth`, osascript confirm dialog, 256-bit base64url secret |
| `site.mjs`, `page.html`, `gen-cert.sh` | The test page served as `https://labshelf.org/spike/helper/` from 127.0.0.1:8443 with a throwaway self-signed cert, plus a CONNECT proxy on 8444 for Firefox |
| `drive-chrome.mjs` | Chrome over CDP: fresh `--user-data-dir`, `--host-resolver-rules="MAP labshelf.org 127.0.0.1:8443"`, `--ignore-certificate-errors`, optional `--ip-address-space-overrides=127.0.0.1:8443=public` and `Browser.setPermission` |
| `drive-firefox.mjs` | Firefox over WebDriver BiDi: fresh `-profile`, prefs in `user.js`, `acceptInsecureCerts`, `permissions.setPermission` |
| `macos/Info.plist`, `macos/README.txt` | The throwaway `.app` bundle that claimed `labshelf://` (registered, measured, unregistered and deleted) |
| `autostart/` | Login-item samples per OS, never installed |
| `evidence/` | Every console log, browser log entry and Helper log line cited below |

How the deployed site differs from the spike: `labshelf.org` resolves to a public address, so Local Network Access (LNA) applies
to every Helper call. Mapping the name to 127.0.0.1 makes the page itself a loopback page, which LNA exempts; so the runs that
matter are the "public" runs, where the page's address was overridden to public (Chrome `--ip-address-space-overrides`,
Firefox `network.lna.address_space.public.override`).

## (a) Does a page on https://labshelf.org open ws://127.0.0.1:<port>?

Observed, Chrome 158 (`evidence/chrome-*.log`):

| Run | Result |
|---|---|
| Page mapped to loopback, no override (`chrome-loopback.log`) | Opens, no permission involved; `hello` answered in 26 ms; pairing and auth succeed |
| Page public, headless, permission untouched (`chrome-public-prompt.log`) | Blocked at once: `WebSocket connection to 'ws://127.0.0.1:27183/' failed: Error in connection establishment: net::ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS`. The Helper saw no request at all |
| Page public, **headed**, prompt unanswered (`chrome-headed-prompt.log`, `chrome-headed-prompt-long.log`) | The socket stays pending while the prompt is up: no open, no error, for as long as the page waits (1.5 s and 12 s probe timeouts both expired) |
| Page public, permission granted by CDP (`chrome-public-granted.log`) | Opens; pairing and auth succeed |
| Page public, permission denied by CDP (`chrome-public-denied.log`) | Blocked at once with the same `ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS` |
| Only `loopback-network` granted (`chrome-public-only-loopback-network.log`) | Opens. Granting only `local-network` or only `local-network-access` still blocks: **the permission that governs 127.0.0.1 in Chrome 158 is `loopback-network`** |

- `navigator.permissions.query` knows `local-network-access`, `local-network` and `loopback-network` in Chrome 158; all three
  read `prompt` on a fresh profile, so the page can tell "not asked yet" from "denied" before it tries.
- Ports with nothing listening fail at once with `net::ERR_CONNECTION_REFUSED` even on a public page with no permission: the
  LNA check (and its prompt) only happens once a port answers. Probing the fallback range therefore prompts at most once.
- Chrome throttles WebSocket connections after failures: in `chrome-url-launch-poll.log` the first sweep of dead ports failed in
  1-27 ms, later probes of the same dead ports each hung for the full 1.5 s timeout. A tight loop over all eight ports turns
  slow (see (d)).

Observed, Firefox 162 (`evidence/firefox-*.log`):

| Run | Result |
|---|---|
| Through the CONNECT proxy, origin exactly `https://labshelf.org` (`firefox-loopback.log`, `firefox-public.log`, `firefox-public-lna-on.log`) | Opens every time, even with the public override and `network.lna.enabled` / `blocking` / `websocket.enabled` forced on: the page's peer is the proxy, so the override did not apply. Origin and Host checks measured here |
| Direct (`network.dns.forceResolve=127.0.0.1`, page at `https://labshelf.org:8443`), public override, permission untouched, headless (`firefox-direct-public.log`) | LNA is on by default in 162: the sockets to the two live ports stayed pending for the whole 8 s probe (headless Firefox keeps the prompt pending instead of denying), then `O Firefox não conseguiu estabelecer uma conexão com o servidor ws://127.0.0.1:27183/.` (the profile's locale is pt-BR: "Firefox could not connect to the server"). Dead ports failed at once |
| Direct, public, `loopback-network` + `local-network` granted by BiDi (`firefox-direct-public-granted.log`) | Opens. 27183 refused the page (its Helper allowed only `https://labshelf.org`, the page was `:8443`), the page fell back and paired on 27184 |
| Direct, public, denied by BiDi (`firefox-direct-public-denied.log`) | Fails at once (0-5 ms), same console error |

- Firefox 162 knows `local-network` and `loopback-network` but rejects `local-network-access` as a PermissionName.
- No mixed-content block in either browser: `ws://127.0.0.1` from an https page is allowed (loopback counts as potentially
  trustworthy). `ws://localhost` also works in both.

**To confirm by hand** (prompt wording, whether a denial is remembered, the PWA window): automation can't show or answer
the headed prompt, and a PWA install would write a shortcut app outside the spike folder.
1. Run `node site.mjs` and `node helper.mjs --confirm dialog`, then start Chrome with a fresh `--user-data-dir`,
   `--host-resolver-rules="MAP labshelf.org 127.0.0.1:8443" --ignore-certificate-errors --ip-address-space-overrides=127.0.0.1:8443=public`
   and open `https://labshelf.org/spike/helper/?probeMs=60000`. Write down the prompt's text and buttons, then click Block.
2. Reload: if the socket fails at once and the page logs `loopback-network: denied`, the denial is remembered. Check
   `chrome://settings/content/siteDetails?site=https://labshelf.org`, reset it, reload, then click Allow.
3. Install the page from the address bar (Install app), open it from the app window, and repeat steps 1-2 there; then
   uninstall the app. Do the same in Firefox with `network.dns.forceResolve` and the public override (Firefox has no PWA install on macOS).

Decision: the site connects directly to `ws://127.0.0.1:<port>`, and the setup assumes an LNA prompt on first use in both browsers.
The page checks `navigator.permissions.query({name: "loopback-network"})` first. On `prompt` it shows its own line ("Your browser
will ask to let labshelf.org reach apps on this device; choose Allow") before it opens the socket. It never times out the probe of
a port while the prompt may be up (no timeout on the first live port; a "still waiting for your browser's permission" note after
3 s). On `denied` it shows how to reset the site permission instead of probing. The PWA is assumed to share the origin's permission
until the hand check says otherwise.

## (b) What the Helper sees: Origin and Host

Observed (`evidence/helper-chrome-loopback.log`, `helper-firefox-direct.log`, `host-origin-curl.log`):

- Chrome 158 and Firefox 162 both send `Origin: https://labshelf.org` (no trailing slash, no port) and
  `Host: 127.0.0.1:27183` for `ws://127.0.0.1:27183/`.
- `ws://localhost:27183/` arrives with `Host: localhost:27183`, same Origin. In Firefox it took 223-396 ms against 5-8 ms for
  127.0.0.1 (localhost resolution tries ::1 first; the Helper listens on 127.0.0.1 only). Chrome: 10 ms.
- A page on another port arrives with `Origin: https://labshelf.org:8443`; an exact-match allow-list refuses it
  (`upgradeRefused ... Origin https://labshelf.org:8443 not allowed`).
- Forged requests with curl: `Host: rebind.attacker.example:27183` is refused (403) even with the right Origin (the
  DNS-rebinding case); a wrong Origin with the right Host is refused (403); only the right pair gets 101.
- A wrong secret closes with 4401 `unknown secret`, and the Helper logs `authRefused`.

Decision: the Helper accepts an upgrade only when Origin is exactly one of `https://labshelf.org` (plus the staging origin and
`http://localhost:<dev port>` in dev builds) **and** Host is exactly `127.0.0.1:<its port>` or `localhost:<its port>`. The page
always uses `127.0.0.1` (faster in Firefox, no IPv6 detour). The Origin check is not authentication (any local process can
forge it), so every operation still needs the pairing secret.

## (c) Native confirm dialog per OS

Observed, macOS 27.0.1 (`evidence/confirm-osascript.log`): `osascript -e 'display dialog "Allow https://labshelf.org to use
LabShelf Helper on this computer?" with title "LabShelf Helper" buttons {"Deny", "Allow"} default button "Deny" cancel button
"Deny" giving up after 3'` blocked for 3.13 s and returned exit 0 with `button returned:, gave up:true`. A give-up must
therefore be read as a denial (the spike's `confirmPairing` does). Clicking Deny returns exit 1 (the cancel button), Allow returns
`button returned:Allow` (by the AppleScript spec, not clicked in this run). Headless: osascript needs a logged-in GUI session.
From a LaunchAgent with `LimitLoadToSessionType Aqua` there is one; over ssh with nobody logged in it fails. Not measured.

Windows (**not measured, to confirm by hand**): `powershell.exe -NoProfile -STA -Command "Add-Type -AssemblyName
System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show('Allow https://labshelf.org to use LabShelf Helper?','LabShelf
Helper','YesNo','Question','Button2')"` blocks and prints `Yes` or `No`; `pickFolderNative` already uses the same `-STA`
Forms route. It has no timeout, so the Helper kills the process after its own deadline. There is no dialog without a desktop session (a service runs in session 0).

Linux (**not measured, to confirm by hand**): `zenity --question --title="LabShelf Helper" --text="Allow https://labshelf.org…"
--ok-label=Allow --cancel-label=Deny --default-cancel --timeout=60` blocks; exit 0 allow, 1 deny, 5 timeout. Fallback `kdialog
--yesno`. Without `DISPLAY`/`WAYLAND_DISPLAY` both exit with an error, and the Helper treats that as a denial.

Hand check (Windows, Linux): 1. run the command above from a terminal in the desktop session; 2. click each button and write down
the exit code / stdout; 3. run it once from a session without a display (ssh) and write down the error.

Decision: pairing needs a native confirm that blocks, run by the Helper (never by the page), with a 60 s deadline. A timeout,
an error or a missing dialog counts as a denial. The default button is Deny. The dialog names the requesting origin and the
6-character code the page shows (so the user can match the page to the prompt). One dialog at a time; a second `pairRequest`
while one is open is answered `pairDenied` with reason `busy`.

## (d) labshelf:// launching the Helper, and how the page learns it is up

Observed, macOS 27.0.1 (`evidence/macos-*.log`, `helper-url-launched.log`, `chrome-url-launch-poll.log`):

- Before registration `open labshelf://pair?x=1` fails: `kLSApplicationNotFoundErr` (-10814). A bare executable can't claim a
  scheme: Launch Services reads `CFBundleURLTypes` from an `.app` bundle's `Info.plist` (kept in `spike/helper/macos/Info.plist`,
  `LSUIElement` true so no Dock icon).
- After `lsregister -f LabShelfSpikeHelper.app`, `open labshelf://pair?x=1` exits 0 and the bundle's executable (a sh stand-in
  for the SEA binary) ran within 1 s with **empty argv** and ppid 1. macOS delivers the URL as an Apple Event
  (`kAEGetURL`), not as an argument, so a plain SEA binary is launched but never sees the URL.
- The polling page (headless Chrome, page on loopback) found the launched Helper on 27183 15 s after launch: Chrome's
  WebSocket throttling of the earlier failed probes made each probe of the eight ports wait the full 1.5 s.
- After `lsregister -u` the scheme is gone (`lsregister -dump` has 0 matches, `open` fails with -10814 again), and the bundle was
  deleted so Launch Services cannot rediscover it.
- Not measured: the browser's "Open LabShelf Helper?" external-protocol dialog when the page link is clicked (headed only),
  to confirm by hand: 1. register the bundle again; 2. click the page's "Open LabShelf Helper" link in Chrome and Firefox and
  note the dialog and its "always allow" box; 3. unregister.

Windows (**not measured, to confirm by hand**): `HKCU\Software\Classes\labshelf` with `URL Protocol` = "" and
`shell\open\command` = `"<exe>" "%1"` (sample `autostart/labshelf-helper.reg`; in real code write an absolute path or a
`REG_EXPAND_SZ`, since `%LOCALAPPDATA%` in a plain string is not expanded). No elevation; the URL arrives as argv.

Linux (**not measured, to confirm by hand**): a `.desktop` file in `~/.local/share/applications` with
`MimeType=x-scheme-handler/labshelf;` and `Exec=… %u`, then `xdg-mime default labshelf-helper.desktop x-scheme-handler/labshelf`
and `update-desktop-database ~/.local/share/applications` (sample `autostart/labshelf-helper.desktop`). The URL arrives as argv.

Decision: the link only **starts** the Helper; it carries no data, since macOS doesn't pass it. The Helper is shipped as a
minimal `.app` bundle on macOS (the SEA binary as `CFBundleExecutable`, `LSUIElement`), as an HKCU class on Windows and a
`.desktop` handler on Linux, all registered by the Helper's own install step. After the click the page polls **the fixed port
only** (27183) every 1 s for 20 s, and sweeps the fallback range once at the end. A full sweep every tick is too slow under
Chrome's throttling.

## (e) Login item per OS

Nothing was installed (samples in `spike/helper/autostart/`, never loaded).

- macOS: a LaunchAgent `~/Library/LaunchAgents/org.labshelf.helper.plist` (`RunAtLoad`, `KeepAlive` on unsuccessful exit,
  `LimitLoadToSessionType Aqua` so the confirm dialog has a GUI session), loaded with `launchctl bootstrap gui/$UID <plist>`,
  removed with `launchctl bootout gui/$UID/org.labshelf.helper` and deleting the file. `plutil -lint` passes on the sample.
  macOS 13+ lists it under System Settings > General > Login Items and notifies the user. **Not measured, to confirm by
  hand**: 1. copy the plist with a real path, 2. bootstrap it, log out and in, check the port answers, 3. bootout and delete it.
- Windows (**not measured**): `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, value `LabShelfHelper` = `"<exe>" --background`
  (in the `.reg` sample). Shows in Task Manager > Startup apps.
- Linux (**not measured**): `~/.config/autostart/labshelf-helper.desktop` (XDG autostart; GNOME and KDE honour it).

Decision: the login item is opt-in (a checkbox in the Helper's settings, default on after the first pairing). The Helper writes and removes
it itself, per user, never elevated. Without it, the `labshelf://` link is the way to start it.

## (f) Fixed port, fallback range, and finding the live port

Observed: 27180-27199 has no entry in macOS's IANA `/etc/services`, and it is below every OS's ephemeral range (macOS and Windows
49152-65535, Linux 32768-60999), so an outgoing connection never takes it. The spike Helper took 27183. A second instance found it
busy and took 27184 (`helper-firefox-direct.log`). The page's sweep skipped 27183 (wrong Origin there) and paired on 27184
(`firefox-direct-public-granted.log`). Dead ports fail in milliseconds until Chrome's throttling starts (see (a), (d)).

Decision: fixed port **27183**, fallback **27184-27190** (8 ports in all). The Helper binds 127.0.0.1 only, on the first free one.
The page tries them in order with `hello`, and only an answer `helperHello` with `id: "labshelf-helper"` counts (another program on
the port won't answer that). It caches the last port that answered (localStorage) and tries that one first.

## (g) Is native messaging still needed?

Observed in the code (not run): the extension uses native messaging for two hosts. `HELPER_HOST_NAME` starts the Helper and hands
over the session port and token (`packages/browser/src/helper/client.ts`). `BRIDGE_HOST_NAME` serves the library locations and file
system (`packages/browser/src/storage/libraryFileSystem.ts`, `sharedSources`). A web page can't use native messaging at all, so
the site path needs none of it.

Decision: D7 stands for the Helper channel: the site and, once moved, the extension use the loopback pairing above, and the
`dev.labshelf.helper` native host is removed with the extension's helper client. The library bridge (`BRIDGE_HOST_NAME`) is a
second consumer the plan must name: either it moves behind the Helper socket or it stays until the extension is retired. Native
messaging can only be removed entirely after that.

## Proposal for session 2

- **Port**: fixed `27183`, fallback `27184`-`27190`. Bind `127.0.0.1` only. The page tries the cached port, then the list in order.
  After a `labshelf://` launch it polls 27183 every 1 s for 20 s.
- **Upgrade checks**: Origin exactly in the allow-list (`https://labshelf.org`, the staging origin, dev localhost in dev builds
  only). Host exactly `127.0.0.1:<port>` or `localhost:<port>`. Otherwise 403 and a log line with the reason.
- **Secret**: 32 random bytes (256 bits), base64url without padding (43 characters), minted by the Helper only after the native
  confirm. The Helper stores only its SHA-256, per paired origin, and compares in constant time. The page keeps it in IndexedDB
  for the origin. A revoke in the Helper's settings deletes the hash.
- **Messages** (JSON text frames in the spike; session 2 may reuse the binary connection format):
  - `hello {app, protocol}` → `helperHello {id: "labshelf-helper", instance, version, port, protocol, paired: boolean}` (no secret
    needed; it identifies the Helper and nothing else)
  - `pairRequest {device, code}` → native confirm → `pairGranted {secret}` | `pairDenied {reason: "denied" | "timeout" | "busy" | "no-dialog"}`
  - `auth {secret}` → `authOk {instance}` | close 4401 `unknown secret`. Auth must be the first frame after `hello` on a
    socket; any other frame first closes with 4401
  - `unpair {}` (authenticated) → `unpaired {}`
- **Decisions (a)-(g)**:
  - (a) direct `ws://127.0.0.1`; expect the LNA prompt (`loopback-network`) in Chrome and Firefox; read the permission
    state first and explain the prompt in the page. Never time out a pending probe on the live port. PWA assumed same origin,
    same permission (hand check).
  - (b) Origin allow-list and Host check both required. The page uses 127.0.0.1.
  - (c) the Helper runs a blocking native confirm with a 60 s deadline; give-up, error or no dialog means deny.
  - (d) `labshelf://` only starts the Helper (macOS `.app` bundle with `CFBundleURLTypes`, HKCU class, `.desktop`
    handler); the page polls the fixed port.
  - (e) per-user login item (LaunchAgent, HKCU Run, XDG autostart), opt-in, written by the Helper.
  - (f) 27183 + 27184-27190, found by `hello` / `helperHello` with the id.
  - (g) remove the Helper native host (D7); the library bridge native host needs its own decision.
