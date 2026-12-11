# Contract: relay

Read when you change the owner's relay Worker, a client that talks to it, or how LabShelf deploys it.

A relay is a Cloudflare Worker the project owner deploys into their own account. It stores the encrypted messages of a [share](collaboration.md#messages) and forwards them over WebSocket. It never holds a key and sees only share ids, doc ids, sizes and timing. One Durable Object holds one share. One more Durable Object, the [inbox](#inbox), holds the [sealed invites](collaboration.md#sealed-invite) sent to the owner, and a third, the [Mirror](remote-library.md#store), holds the owner's read-only [remote library](remote-library.md#contract-remote-library) while it is turned on. Workers and clients update separately, so both sides follow every rule here.

## Versions

- The protocol is `major.minor`, carried by every HTTP body and socket message. Removing or reshaping an endpoint, field or message raises the major. A minor only adds optional fields and message types.
- A client works with any Worker of its major. Receivers ignore unknown JSON keys, unknown message types and trailing bytes.
- Another major is refused: the Worker answers `incompatibleVersion`, and the client stops and tells the user to update LabShelf or the relay.
- `GET /version`, on the relay and on the share Worker, returns the Worker build `<major>.<minor>.<patch>`; the patch counts Worker changes that keep the protocol. Its optional field `migrationTag` names the last Durable Object migration the Worker has applied, from its own list (`RELAY_MIGRATIONS` or `SHARE_MIGRATIONS`, [Deploy](#deploy)). A missing `migrationTag` means no migration is applied, so an update sends every step; the client refuses a tag it does not recognise and tells the user to update LabShelf.
- Minor 1 (`2.1`) adds the [inbox](#inbox) endpoints and the `Inbox` class (migration tag `v2`).
- Minor 2 (`2.2`) adds the [Mirror](remote-library.md#store): the `/mirror/*` endpoints and the `Mirror` class (migration tag `v3`).
- Minor 3 (`2.3`, build `2.3.0`) moves the `Mirror` class to the share Worker (share migration `v1`; the relay never declares it) and adds `GET /version` to the share Worker.
- Minor 4 (`2.4`, build `2.4.0`, `RELAY_PROTOCOL_MINOR = 4` in `packages/core/src/relay/protocolVersion.ts`) adds the [cloud-primary](remote-library.md#switch) Mirror: `cloudPrimary` in the Mirror settings and status, `POST /mirror/edit-batch`, `GET /mirror/status` with a mirror session, and `GET /mirror/index` with the owner secret (the pull of a cloud-primary library).
- No compatibility with earlier protocol versions, Workers or stored accounts is kept while LabShelf has no real users.

## Auth

- The owner secret is a Worker secret set at deploy and kept only on the owner's devices. It authorises `/claim` on the relay Worker. The share Worker has its own owner secret, which authorises the owner requests of [share links](share-link.md#worker-endpoints); the two secrets are independent.
- A share's first `/claim` stores the SHA-256 of its relay token (hex of the decoded bytes), so the Worker never holds the token. Another hash for a claimed share is refused.
- The owner secret also authorises `GET /inbox` and `DELETE /inbox/<id>`, and every Mirror write: `PUT /mirror/owner`, `POST /mirror/lease`, `POST /mirror/rows` and `DELETE /mirror/rows`.
- A Mirror session token authorises the Mirror reads, `GET /mirror/index` and `GET /mirror/file/<path>`, sent as `Authorization: Bearer <session>`. `POST /mirror/session` issues it after checking a Cloudflare access token against the stored owner email ([Page session](remote-library.md#page-session)). It is an HMAC of `{exp}` keyed with the owner secret and lasts 4 hours, so the Worker stores no session. The access token is discarded, never stored or logged.
- An inbox token lets a sender post to the inbox for one recipient fingerprint: base64url(HMAC-SHA-256(K, UTF-8 of the fingerprint)) with K = HKDF-SHA-256(owner secret UTF-8, empty salt, info `inbox-token`, 32 bytes). The owner's app derives it and publishes it in its [card](collaboration.md#members) and its [directory row](directory.md#row); the Worker recomputes it, so it stores no token.
- The directory proves a forward with an ECDSA P-256 signature checked against the directory public key built into the relay Worker ([Forward](directory.md#forward)).
- `/ticket` trades a relay token for a short-lived signed ticket, an HMAC keyed from the owner secret. It is checked only when a socket opens; an open socket outlives it. Clients treat it as opaque.
- The owner signs in to Cloudflare (Authorization Code with PKCE) to deploy the relay. The desktop app and the extension use the loopback redirect `http://127.0.0.1:8976/callback`. The website (`/app/`) opens a popup to Cloudflare's authorize URL with `redirect_uri` `https://labshelf.org/open/`, the relay scopes and the state `popup.` plus a random value. When `/open/` gets a code (or an `error`) with a `popup.` state, it posts `{code, state}` (or `{error, state}`) on BroadcastChannel `labshelf-oauth` and closes. It never exchanges or stores that code. The opener ignores any message with another state. It exchanges the code through `/api/oauth/token` with the PKCE verifier it kept in memory, and writes the tokens through the secret store (`bx.secrets`, encrypted on the website). If the browser blocks the popup, a Sign in button opens it from a click. Closing the popup, aborting or 10 minutes without an answer cancels the sign-in.
- The website refreshes the tokens through `https://labshelf.org/api/oauth/token` with `grant_type=refresh_token` (the proxy forwards `refresh_token` for the same client only, since Cloudflare's token endpoint sends no CORS header); the extension and the desktop app refresh against `dash.cloudflare.com` directly.

## Endpoints

UTF-8 JSON bodies, answered to any origin (no cookies are involved). A client reads an unknown error code as a refusal.

- `GET /version`: public.
- `POST /claim`: owner secret as bearer.
- `POST /ticket`: relay token.
- `GET /project/<share id>?ticket=<ticket>`: WebSocket upgrade.
- `POST /inbox`: an inbox token as bearer, or a directory signature, or both ([Inbox](#inbox)).
- `GET /inbox`, `DELETE /inbox/<id>`: owner secret as bearer.
- `/mirror/*`: the [remote library](remote-library.md#routes). Writes take the owner secret as bearer, reads a session token, and `POST /mirror/session` a Cloudflare access token in its body:

| Route | Auth | Body | Answer |
|---|---|---|---|
| `PUT /mirror/owner` | owner secret | `{email}` | `{v}` |
| `POST /mirror/lease` | owner secret | `{deviceId, action}`, action `acquire`, `renew` or `release` | `{v, held}` |
| `POST /mirror/rows` | owner secret | `{put: [{path, kind, hash, size, value}], delete: [path]}`, under 1 MiB | `{v}` |
| `DELETE /mirror/rows` | owner secret | none | `{v}`; clears every row and the owner email |
| `POST /mirror/session` | none | `{accessToken}` | `{v, session, expires}`, or `{v, error}` with `off`, `other_account`, `unauthorized` or `rateLimited` |
| `GET /mirror/index` | session | none | `{v, rows: [{path, kind, hash, size, updated}]}` |
| `GET /mirror/file/<path>` | session | none | the row's value, whole |

A `POST /mirror/rows` body over 1 MiB is refused `tooLarge` (413). The Mirror routes answer any origin and `OPTIONS` like the other routes.

The Mirror adds two refusals to the relay's list, `off` (wire `off`) and `otherAccount` (wire `other_account`), both with status 403; the rest of the list keeps its statuses (`malformed` 400, `incompatibleVersion` 400, `unauthorized` 401, `forbidden` 403, `notFound` 404, `claimed` 409, `inboxFull` 409, `tooLarge` 413, `rateLimited` 429). A client reads an unknown code as a refusal.

The relay Worker does not serve `/share/*`; those paths belong to the [share Worker](share-link.md#worker-endpoints) and the relay refuses them.

## Inbox

One SQLite Durable Object per relay Worker holds the sealed invites waiting for the owner. Each costs the owner a few requests a day on their own free plan.

- `POST /inbox` takes `{sealed, from, ts?, sig?}`. It is the one request body without `v`, because the directory builds it ([Forward](directory.md#forward)); a `v` of another major is still refused. `sealed` is a sealed invite envelope, `from` the sender's fingerprint, `ts` the epoch ms the directory signed at, `sig` the directory signature over `labshelf-directory-forward-v1\n<sealed.to>\n<SHA-256 of canonicalJson(sealed), base64url>\n<ts>`.
- It is accepted when the bearer is the inbox token of `sealed.to`, or when `sig` verifies and `ts` is within 10 minutes of the Worker's clock. A bearer that is not that token is refused `unauthorized` even with a valid `sig`, so a forward carrying the recipient's token also proves the recipient is this owner. A request with neither proof is refused before the Durable Object is reached, so it costs one Worker request.
- Limits, checked in the Durable Object after expired invites are dropped: `canonicalJson(sealed)` at most 16 KiB (UTF-8), else `tooLarge`; at most 50 pending invites, else `inboxFull`; at most 10 accepted invites per `from` per UTC day, else `rateLimited`.
- A request body over 64 KiB is refused `tooLarge` before it is parsed. Statuses: `unauthorized` 401, `tooLarge` 413, `inboxFull` 409, `rateLimited` 429.
- An invite's id is the SHA-256 of `canonicalJson(sealed)`, base64url. Posting one already held answers ok again and counts nothing. Answers `{v, id}`.
- `GET /inbox` answers `{v, invites: [{id, sealed, from, received}]}`, oldest first; `received` is epoch ms. `DELETE /inbox/<id>` answers `{v}`, also for an id it does not hold.
- The inbox never opens an invite; the owner's app opens it and checks its signature, recipient and expiry.

## Socket messages

Binary only; a text message is ignored. Binary avoids base64, which adds a third to every stored frame. Every message starts with `major`, `minor` and a type byte. A message is at most 1 MiB, and stored frames are smaller by a margin so every stored frame fits a `rows` answer.

- `put` stores a frame under the share's next cursor, answers `accepted` and sends `stored` to the other peers.
- `since` answers `rows` above a cursor, preceded by the doc's snapshot when its `covers` is above the cursor. With `more`, ask again from the last cursor.
- `snapshot` replaces the doc's snapshot and deletes the rows it covers. A `covers` that is not above the stored one, or is past the last cursor, is refused `staleSnapshot`.
- `forward` delivers a frame to one peer or all others and stores nothing.
- On open the new socket gets the peer list and the others `joined`; on close they get `left`.

## Client obligations

The free plan bills per request and per row written, and counts incoming socket messages, so per-keystroke writes would exhaust it. Every client:

- `put`s only `update` messages (epoch and seq 0), at most one per doc at a time while typing, merging updates in between, flushed when typing stops, before the socket closes and again after a reconnect if never accepted; a client leaving a relay waits, bounded, for the relay to answer its outstanding puts before closing;
- sends sync steps, acks, awareness and blobs with `forward`, never `put`;
- on socket open asks `since` for the index, then each held doc, from its last saved cursor, and saves a cursor only after applying the rows below it;
- after catch-up puts what the doc holds beyond the state the relay is known to hold, so offline edits reach the relay and a fresh relay is seeded;
- writes a `snapshot` (a `syncStep2` with epoch and seq 0 holding the whole doc) after many rows since the last one, only when caught up and holding the lowest awareness id it sees; `staleSnapshot` is expected;
- fetches a ticket per socket, and reconnects with backoff.

## Deploy

The owner's LabShelf uploads two Workers through the Cloudflare API: the relay Worker and a separate [share Worker](share-link.md#worker-endpoints) that serves paper share links.

- Sign-in is OAuth Authorization Code with PKCE. The redirect `http://127.0.0.1:8976/callback` is registered with Cloudflare and must match exactly, so the port cannot change. After the exchange the browser is sent to `https://labshelf.org/connected/?service=cloudflare` (`&error=<code>` on failure), never with a token or code.
- TRAP: Cloudflare rotates the refresh token on every refresh, and two refreshes with one token can revoke the grant. New tokens are stored before use and one refresh runs at a time.
- Without a reachable loopback port (SSH, Codespaces) the owner pastes an API token with the same permissions as the OAuth scopes.
- Each Worker gets a random script name `ls-<12 lowercase base32 chars>` drawn with `crypto.getRandomValues`. Script names do not appear in certificate logs, so the Worker hosts cannot be guessed. The relay account stores the relay Worker's name as the required field `workerName`.
- The relay Worker has two SQLite-backed Durable Objects of its own (`ROOM` bound to `Room`, `INBOX` bound to `Inbox`), binds `MIRROR` to the `Mirror` class of the share Worker (`{type: "durable_object_namespace", name: "MIRROR", class_name: "Mirror", script_name: <share Worker name>}`), and has a KV namespace titled `labshelf-relay` (bound but not used by the relay endpoints) and the owner secret. The share Worker has its own name, KV namespace titled `labshelf-share`, owner secret, entry and bundle, and holds the [remote library](remote-library.md#store): its entry exports the SQLite-backed `Mirror` class, bound as `MIRROR`, so a relay rotation keeps the remote library. The relay account stores it as the required field `shareWorker {name, url, ownerSecret, kvNamespaceId, r2Bucket?}`.
- R2 is optional. The OAuth scopes cannot create a bucket, so the owner creates the bucket `labshelf-mirror` in the Cloudflare dashboard; `bindMirrorBucket` then uploads the share Worker again with `{type: "r2_bucket", name: "MIRROR_BUCKET", bucket_name: "labshelf-mirror"}` and stores `shareWorker.r2Bucket`, and `unbindMirrorBucket` uploads it without the binding and clears the field. Every later share Worker upload sends the binding again while `r2Bucket` is set. An upload Cloudflare refuses over the bucket reads "Create the R2 bucket labshelf-mirror first (R2 needs a card on your Cloudflare account)." An account missing `workerName` or `shareWorker` is invalid, and the owner connects again; no earlier account, Worker or protocol version is kept compatible.
- Connect first looks for LabShelf Workers already in the account (`findLabShelfWorkers`), then deploys the share Worker first, then the relay, which binds the share Worker's `Mirror` by its script name. A failed deploy can be repeated; it reuses each KV namespace by title.
- Adoption: a library set up on labshelf.org/app lives in Workers the computer did not deploy. Discovery lists the account's `ls-` scripts and reads their bindings: the share Worker binds `MIRROR` to `Mirror` without a `script_name`; the relay binds `ROOM`, `INBOX` and `MIRROR` by script name to that share Worker and answers `GET /version`. Connect adopts what it finds (progress step `adopting`): each adopted Worker gets a fresh `OWNER_SECRET` (Cloudflare never returns one), its KV id comes from its `KV` binding or else the namespace with its title, and the share Worker keeps its R2 binding (`shareWorker.r2Bucket`). A share Worker without a healthy relay gets a new relay. Adopted Workers are then updated as at start-up, and once the relay serves the app registers the [directory row](directory.md#row) again (`syncDirectory({refresh: true})`), since its inbox token derives from the old owner secret. VS Code and the browser extension then say "LabShelf found your library in Cloudflare and connected to it."
- labshelf.org/app is an owner device for a library it set up: it stores the account like the extension, every Cloudflare call goes through the site's [proxy](directory.md#endpoints), and its setup runs under the browser's lifecycle lock, waiting for it, so a second tab reuses the stored account. On start, when the stored relay answers `401` to the stored owner secret (a computer adopted the account), the site forgets the account and tokens (INFO only). A stored account whose relay Worker Cloudflare no longer has gets a new relay through `repairOwnRelay` when the owner runs the setup again; the site does not adopt an account it holds no record of, since adoption would replace a computer's owner secrets.
- Durable Object migrations are two append-only lists of tagged steps in `relayPaths.ts`. `RELAY_MIGRATIONS`: `v1` adds `Room`, `v2` adds `Inbox` (`new_sqlite_classes`); the relay binds `Mirror` in the share Worker by script name. `SHARE_MIGRATIONS`: `v1` adds `Mirror`. An update re-uploads a Worker keeping its secrets and sends only the steps of its own list after the deployed tag, which the Worker reports in `GET /version` ([Versions](#versions)), so new classes reach deployed Workers and stored rows survive.
- The owner's app updates a deployed Worker only when its bundled build is higher; relay and share Worker go through the same update. The start-up update (`updateOwnRelay`) updates the share Worker first, reading `/version` at its address, then the relay, so the class the relay binds exists before the relay drops its own. A share Worker whose `/version` answers 404 or cannot be read counts as build `0.0.0` with no migration tag and gets every step. The share Worker is never rotated, so rotating the relay Worker keeps public links and the remote library.
- Rotation (`rotateRelay`, from a command or on detected abuse) runs under the same lock as the start-up update and the retirement (the browser's update lock; in VS Code the lifecycle lock, which also covers update and retire). In order, it: deploys a relay Worker with a new name, bound to the `Mirror` of `account.shareWorker.name`; stores it as the current relay, with the old one as `retiring {workerName, relayUrl, ownerSecret, kvNamespaceId, retireAfter}` where `retireAfter` is the rotation time + 24 h; waits until the new relay serves; offers it to every share (connected ones claim it and list it, stored invites of unconnected shares gain it); waits `RELAY_LISTING_WAIT_MS` (10 s) so the listing reaches collaborators through the old relay, which the owner's devices leave as soon as it is withdrawn; withdraws the old address from the lists and stored invites; and calls the optional directory-registration callback. A rotation finds a relay still `retiring` within its grace period and reports it pending instead of rotating again.
- Start-up repair (`repairOwnRelay`) runs before the start-up update, under the same lock (VS Code and the browser extension). A relay that answers `GET /version` is left alone, with no Cloudflare API call. Otherwise `repairRelayAddress` reads the Worker's workers.dev address: an address that is off is turned on and the app waits until the relay serves; an address that is on (an outage, the network) or an account that does not serve the URL is left alone. A relay Worker Cloudflare no longer has (404, the 1042 page on every path) is replaced by a rotation, after checking the share Worker the same way: when the share Worker is gone too, the remote library is gone, nothing is rotated or deleted, and the owner is asked to disconnect and connect Cloudflare again. A rotation started by the repair first deletes a relay still `retiring` (the current one is dead), so only the dead relay is left `retiring`; its later retirement counts the missing script as deleted. VS Code tells the owner when it turned the relay back on or set up a new one. After the repair and the update, the apps run `syncDirectory`, so the [directory row](directory.md#row) names the relay the repair kept or deployed.
- Both relays bind the one KV namespace titled `labshelf-relay`. `retireRelayIfDue` (at start-up and hourly) deletes the retiring Worker's script once `now >= retireAfter`, never before. It deletes the old KV namespace only when its id differs from the current relay's, and then clears `retiring`. A failed deletion keeps the field, so the next check retries. A disconnect also deletes a retiring relay.
- The abuse check (`decideAbuseRotation`) rotates past 60% of the free plan's 100,000 daily requests before 12:00 UTC, past 80% at any time, or after a 1027 limit refusal. It reads the relay script's requests of the current UTC day from GraphQL `workersInvocationsAdaptive`. The site skips it: its proxy refuses GraphQL.
- Neither rotation nor retirement deletes the share Worker; only a disconnect does.
- The relay Worker forwards `/mirror/*` to the one `Mirror` object on its internal paths, which are not public: `PUT /owner`, `GET /owner`, `POST /lease`, `POST /rows`, `DELETE /rows`, `GET /index` and `GET /file?path=`. It checks the owner secret (`checkOwnerSecret`) or the session token before forwarding.
- App bundles that define `RELAY_WORKER_SCRIPT` also define `SHARE_WORKER_SCRIPT`.
- A disconnect takes the relay out of the shares, deletes both Workers and their KV namespaces, and only then forgets the account, so a failed deletion can be retried.
- Local dev relay, never for production: `LABSHELF_DEV_RELAY_SECRET=<secret> node scripts/dev/localRelay.mjs --port 8787 [--data <dir>]` runs this Worker's own code (`answerRelayRequest`, `Room`, `Inbox`, `Mirror`) on a Node server bound to `127.0.0.1` only, with the secret as the owner secret. The Durable Objects and KV run on `node:sqlite`, in memory or one file per object under `--data`. A `/project/<id>` upgrade passes the same ticket check, then a `ws` socket stands in for the hibernating socket (no hibernation; 1 MiB messages). Clients reach it through `LABSHELF_DEV_RELAY_URL` (`http://127.0.0.1:8787`) and `LABSHELF_DEV_RELAY_SECRET`. `node scripts/dev/localRelay.smoke.mjs` claims a share, connects two sockets and checks joined, a forwarded binary frame and left.
- Dev account override, never for production: when VS Code runs with both `LABSHELF_DEV_RELAY_URL` and `LABSHELF_DEV_RELAY_SECRET` set, the relay store sharing reads (`ShareFlowPorts.relay`, and the Offer Relay command) returns a stand-in account (`withDevRelayAccount`, `packages/vscode/src/relay/node/devRelay.ts`): `relayUrl` from the URL, `ownerSecret` the secret, `accountId`, `workerName` and `kvNamespaceId` `local`, `credential {kind: "token", token: "local"}`, `shareWorker {name: "local", url: relayUrl, ownerSecret, kvNamespaceId: "local"}`. The Cloudflare lifecycle (connect and disconnect commands, start-up update, rotation, retirement, hourly abuse check) and the directory's access token read a store that answers no account, so nothing reaches api.cloudflare.com on its own while the override is set. With either variable unset both read the stored account. Relay URLs may be `http:` only on loopback ([relay host](share-link.md#relay-host)).
