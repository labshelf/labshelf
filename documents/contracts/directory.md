# Contract: directory

Read when you change the LabShelf directory that delivers first-contact invites by email, a client that talks to it, its limits or how it is deployed.

The directory lets a user invite someone by email when the two have never exchanged an invite link. It maps a keyed email to the recipient's inbox and public keys, and forwards a sealed invite to that inbox for the sender. It runs on the Cloudflare free plan (Workers Free and D1 free) and never leaves it: when a limit refuses, the app falls back to the invite link and says so. Clients call it only when the user acts; they never poll.

## Hosting

- The directory runs in the `labshelf-website` Worker with a D1 database. `assets.run_worker_first` is `["/api/*"]`, so only `/api/*` reaches the Worker code; every other path is a static asset.
- Worker secrets: `DIRECTORY_SECRET` (the HMAC key for email keys) and `DIRECTORY_SIGNING_KEY` (the directory's ECDSA P-256 private key, PKCS#8 PEM). The matching public key is built into the [relay Worker](relay.md), which checks every forward ([Forward](#forward)).
- The Worker and the D1 database are deployed by hand with wrangler. LabShelf apps never deploy or update them.

## Identity

- A user's identity is the verified email of their Cloudflare account. Every call that names a caller sends the user's Cloudflare access token as a bearer token.
- The directory calls `GET https://api.cloudflare.com/client/v4/user` once with the token, takes `result.email` and discards the token. The token is never logged, stored or forwarded. `/user` has no verified flag, so the email of an account that answers `/user` counts as verified; a token `/user` refuses (no User Details Read scope, expired, revoked) or an answer without an email is refused `unauthorized`.
- Register and unregister act on the caller's own row. A sender on `lookup` and `send` authenticates the same way: the directory resolves the token to the sender's email and requires that the sender has a registered row; otherwise it answers `unauthorized`.

## Row

One D1 row per registered user:

| Field | Value |
|---|---|
| `emailKey` | HMAC-SHA-256(`DIRECTORY_SECRET`, lowercased email), base64url. Primary key. |
| `inboxUrl` | The base URL of the user's inbox on their relay Worker. |
| `inboxToken` | The token that lets the directory post to that inbox. |
| `encryptionKey` | The user's P-256 encryption public key, raw uncompressed, base64url. |
| `signingKey` | The user's P-256 signing public key, raw uncompressed, base64url. |
| `updatedAt` | Epoch ms of the last register. |

- The raw email is never stored; a lookup lowercases the given email and computes its key.
- The row exists for [Remote access](remote-library.md#switch) too, not only for invitations by email: labshelf.org/app finds the owner's relay through it.
- The row follows the owner's current relay. After every rotation an existing row is moved, also with invitations off. At start-up of VS Code and the browser extension, after the [relay repair](relay.md#deploy), `syncDirectory` re-registers a row that names another relay and creates a missing row only while invitations or Remote access are on; a failure is logged and retried at the next start.
- A user's fingerprint is the first 16 bytes of SHA-256(`encryptionKey` raw || `signingKey` raw), base64url, as in [collaboration](collaboration.md#identity).

## Endpoints

UTF-8 JSON bodies over `POST`, except the token proxy, which takes a form body, and `/api/cloudflare/*`, which passes the method and body through. Every route answers the CORS preflight (`OPTIONS`). Errors are JSON `{error: <code>}` with one of `unauthorized`, `not_found`, `rate_limited`, `too_large`, `bad_request`, `unavailable`. A client reads an unknown code as a refusal and offers the invite link.

- `POST /api/directory/register`: bearer access token; body `{inboxUrl, inboxToken, encryptionKey, signingKey}`. Creates or replaces the caller's row and sets `updatedAt`. Answers `{ok: true}`.
- `POST /api/directory/unregister`: bearer access token; empty body. Deletes the caller's row. Answers `{ok: true}`, also when no row existed.
- `POST /api/directory/lookup`: bearer access token of a registered sender; body `{email}`. Answers the recipient's public keys `{encryptionKey, signingKey, fingerprint}`, which the sender needs to seal the invite. Nothing else of the row is returned.
- `POST /api/directory/send`: bearer access token of a registered sender; body `{email, sealed}`, where `sealed` is the invite already sealed to the recipient's keys. The directory looks up the recipient and forwards the sealed invite to their inbox ([Forward](#forward)). Answers `{ok: true}` once the inbox accepted it; an inbox that refuses or cannot be reached answers `unavailable`.

- `POST /api/directory/self`: bearer access token; empty body. Answers `{relayUrl}`, the row's `inboxUrl` (the relay serves its inbox at the root) for the token's own email, so another device of the same user finds their relay. It never answers `inboxToken` or the keys. A token `/user` refuses answers `unauthorized`; an email with no row answers `not_found`.
- `POST /api/relay/repair`: bearer access token of the owner's Cloudflare sign-in (the Mirror button's token, which carries `workers-scripts.admin`); empty body. The page cannot call `api.cloudflare.com` (no CORS header for labshelf.org), and a relay whose workers.dev address is off answers Cloudflare's own 404 "error code: 1042" without CORS, so the page sees only a failed fetch; this route does the Cloudflare calls for it. It touches only the relay registered for the token's own email (the row's `inboxUrl`), finds the account that owns its workers.dev subdomain, and turns that Worker's workers.dev address on when it is off. Answers `{state}`: `reEnabled` (it was off and is on; Cloudflare takes seconds to serve it), `enabled` (already on, the failure is something else), `missing` (the account holds no such Worker), `notOwned` (no account the token reaches serves that address) or `forbidden` (Cloudflare refused the token with 401 or 403, as the /open/ handoff token that only reads user details). Never an account id or Worker name. Limit 10 per caller per hour (`rate_limited`); an email with no row answers `not_found`; any other Cloudflare failure answers `unavailable`. The Worker logs nothing of the call.
- `POST /api/oauth/token`: the app's OAuth code exchange and token refresh, proxied because the Cloudflare token endpoint sends no `Access-Control-Allow-Origin`, so a browser cannot call it directly. The form body is at most 8 KiB (`too_large` past it). `grant_type=authorization_code`, `client_id=6bf60d8231e753c5249c7044aa0c4aff`, `redirect_uri=https://labshelf.org/open/`, `code` and `code_verifier` must each appear exactly once, else `bad_request`. `grant_type=refresh_token` takes the same `client_id` and exactly one `refresh_token`, with no `redirect_uri`. Only those five fields (three for a refresh) are forwarded to `https://dash.cloudflare.com/oauth2/token`; the answer is that endpoint's status and JSON with `Cache-Control: no-store` and CORS. A failed fetch or a non-JSON answer is `unavailable`. The proxy holds no secret and logs nothing.
- `GET|POST|PUT|DELETE /api/cloudflare/<path>`: a narrow pass-through to `https://api.cloudflare.com/client/v4/<path>` for the signed-in owner's account setup in `labshelf.org/app`, proxied because the Cloudflare API sends no CORS header for labshelf.org. Needs `Authorization: Bearer <token>` (else `unauthorized`), forwarded unchanged with the `Content-Type` and the raw body bytes (at most 256 KiB, `too_large` past it). Answers the upstream status, body and content type with CORS and `Cache-Control: no-store`; an unreachable Cloudflare is `unavailable`. Only this exact allow-list is forwarded (ids and script names `[A-Za-z0-9_-]+`; anything else, a `..` path, or a query other than `per_page=<digits>` or `force=true`, answers 403 `{error: "forbidden"}` without a Cloudflare call): `GET /accounts`, `GET /user`, `GET /user/tokens/verify`, `GET|POST /accounts/:a/storage/kv/namespaces`, `DELETE /accounts/:a/storage/kv/namespaces/:id`, `GET|PUT /accounts/:a/workers/subdomain`, `GET /accounts/:a/workers/scripts`, `PUT|DELETE /accounts/:a/workers/scripts/:n`, `GET /accounts/:a/workers/scripts/:n/settings`, `PUT /accounts/:a/workers/scripts/:n/secrets`, `GET|POST /accounts/:a/workers/scripts/:n/subdomain`. The preflight allows `GET, POST, PUT, DELETE` and the headers `authorization, content-type`. It is a prefix route (the others are exact paths) and charges one write to the usage row. The Worker logs nothing of the call.

TRAP: an unregistered email and an unknown one both answer `not_found` on `lookup` and `send`, so the directory reveals nothing about who uses LabShelf. The app shows only "No LabShelf invitations for this email; copy the invite link instead".

## Forward

- `send` POSTs to `<inboxUrl>/inbox`, authorised with the recipient's `inboxToken`, the JSON body `{sealed, from, ts, sig}`: `from` is the sender's fingerprint, `ts` the epoch ms of signing.
- `sig` is ECDSA P-256 with SHA-256, P1363 encoding, base64url, over the UTF-8 string `labshelf-directory-forward-v1\n<recipient fingerprint>\n<SHA-256 of the canonical JSON of sealed, base64url>\n<ts>`. Canonical JSON is `canonicalJson` of core (keys sorted, no whitespace), UTF-8; the 16 KiB cap is measured on the same bytes.
- The deployed directory public key (raw uncompressed P-256, base64url) is `BMmUprgH9ehXtuPRb-e5VmBOSqUfecllJZQRTBs1joI3LCnUMoI5wWlr_1V8_rQN879xBSyRksHciDGokUCd0hQ`.
- The inbox verifies `sig` with the directory public key built into the relay Worker, checks the recipient fingerprint is its own and refuses a `ts` older than 10 minutes. The sender's identity inside the invite is proven by the sealed invite itself, not by `from`.

## Limits

Counters live in D1, keyed by day or hour, and rows for past periods are pruned. Any limit answers `rate_limited` except the global caps.

- A sealed invite is at most 16 KiB, matching the inbox; a larger one is refused `too_large`.
- `register`: at most 10 per hour per `emailKey`.
- `lookup`: at most 30 per hour per sender.
- `self`: at most 30 per hour and 100 per day per caller, counted before the row lookup and shared with no other route.
- `send`: at most 20 per day per sender, at most 3 per day per (sender, recipient) and at most 10 per day per recipient from all senders.
- Global: at most 50,000 directory requests and 50,000 D1 writes per day. Past either cap every call answers `unavailable` until the day rolls over, so the free plan is never exceeded.

## Never returned or stored

- The inbox token is stored but never returned by any endpoint, `self` included; only the directory uses it, to forward.
- The inbox URL is returned only to the row's own owner, as `relayUrl` on `self`; `lookup` and `send` never return it.
- The raw email is never stored or returned; only its keyed hash is kept.
- The Cloudflare access token is never stored, logged or forwarded.
- The token proxy stores and logs nothing: not the authorization code, the PKCE verifier or the tokens Cloudflare answers.

## Deploy

The first setup (steps 1 to 5) is by hand, once, by the owner of the LabShelf Cloudflare account, from `website/` in a checkout (wrangler is not a repo dependency; `npx` fetches it). After that, step 6 runs by itself: `.github/workflows/website-deploy.yml` first runs a `test` job (typecheck and tests of `@labshelf/website` and `@labshelf/browser`) and deploys production only when it passes, on every push to `main` that changes `website/`, `packages/core/`, `packages/browser/`, `pnpm-lock.yaml` or the workflow. Make `test` a required status check in the branch protection of `main`; a `pull_request` trigger would run it before the merge. Started by hand from the Actions tab, the workflow deploys the staging Worker by default (see below) and redeploys production only when `production` is chosen on `main`. Wrangler is pinned to an exact version (`WRANGLER_VERSION`), so a new release never changes a deploy until the line is edited. It reads the repository secrets `CLOUDFLARE_API_TOKEN` (the Edit Cloudflare Workers template, scoped to the LabShelf account and the `labshelf.org` zone; the staging Worker and its D1 database also need account-level Workers and D1 permissions) and `CLOUDFLARE_ACCOUNT_ID`. Migrations stay by hand (step 3), because the workflow does not apply them. The D1 database is `labshelf-directory`, bound as `DB`; migrations live in `website/migrations/`.

1. Sign in to the LabShelf account and create the database, which prints its `database_id`:
   ```sh
   cd website
   npx wrangler login
   npx wrangler d1 create labshelf-directory
   ```
2. Paste the printed `database_id` into `website/wrangler.jsonc` (`d1_databases[0].database_id`, replacing the zero placeholder) and commit it; it is not a secret.
3. Create the tables:
   ```sh
   npx wrangler d1 migrations apply labshelf-directory --remote
   ```
4. Set `DIRECTORY_SECRET` to 32 random bytes. Changing it later orphans every row, and users register again.
   ```sh
   openssl rand -base64 32 | npx wrangler secret put DIRECTORY_SECRET
   ```
5. Generate the signing key, set it as `DIRECTORY_SIGNING_KEY` (PKCS#8 PEM) and print its public key, raw uncompressed base64url, which is the directory public key built into the relay Worker. Keep `directory-signing.pem` offline and delete it from the checkout.
   ```sh
   openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 | openssl pkcs8 -topk8 -nocrypt -out directory-signing.pem
   npx wrangler secret put DIRECTORY_SIGNING_KEY < directory-signing.pem
   openssl pkey -in directory-signing.pem -pubout -outform DER | tail -c 65 | base64 | tr '+/' '-_' | tr -d '=\n'; echo
   ```
6. Deploy. `build.command` in `wrangler.jsonc` runs `pnpm run build` first, so `dist/` (the share page, the demos and pdf.js) and `app/` (the browser package's `build:site` output with the manifest and service worker, [code.md](../code.md#placement)) are always published; neither is committed, and the build needs `pnpm install` in the checkout.
   ```sh
   npx wrangler deploy
   ```
7. Smoke check, and open question (g) of the spike (D1 binds on the free plan, and only `/api/*` runs the Worker first). The first curl prints `{"error":"unauthorized"} 401` (Cloudflare's `/user` refuses the fake token); the D1 query shows today's `usage` row the curl wrote; the `self` and `oauth/token` curls print `401` and `400`; the next three print `200`, `200` and `404` (static pages serve, migrations are not published). With `wrangler tail` open, loading `https://labshelf.org/` in a browser logs nothing, while the first curl logs one POST.
   ```sh
   curl -s -w ' %{http_code}\n' -X POST https://labshelf.org/api/directory/lookup -H 'authorization: Bearer not-a-token' -d '{"email":"a@b.c"}'
   curl -s -w ' %{http_code}\n' -X POST https://labshelf.org/api/directory/self -H 'authorization: Bearer not-a-token'
   curl -s -w ' %{http_code}\n' -X POST https://labshelf.org/api/oauth/token -d 'grant_type=authorization_code'
   npx wrangler d1 execute labshelf-directory --remote --command "SELECT day, requests, writes FROM usage"
   curl -s -o /dev/null -w '%{http_code}\n' https://labshelf.org/
   curl -s -o /dev/null -w '%{http_code}\n' https://labshelf.org/connected/
   curl -s -o /dev/null -w '%{http_code}\n' https://labshelf.org/migrations/0001_directory.sql
   npx wrangler tail labshelf-website
   ```

- The Worker also serves `/runtimes/*` from the R2 bucket `labshelf-assets` (bound as `ASSETS_BUCKET`), so `run_worker_first` lists `/api/*` and `/runtimes/*`. `/runtimes/<name>/<version>/<path>` answers the object at key `runtimes/<name>/<version>/<path>` with `cache-control: public, max-age=31536000, immutable` and an ETag, and 404 for a key the bucket does not hold. The app uses these files when LabShelf Helper is not connected (`packages/browser/src/runtimes/`) and checks their sha256 before using them. Upload them before deploying an app that pins them, and again only when a pin changes. Sign in to the LabShelf account first (`npx wrangler login`; its token needs R2 write), then from the repository root:
  ```sh
  node website/tools/uploadRuntimes.mjs
  node website/tools/uploadLatex.mjs <folder for 4 GB of downloads>
  ```
  - `uploadRuntimes.mjs` uploads the Typst wasm and fonts, Pyodide with the packages cells load, and WebR with a part of its package repository (about 220 files), and writes their hashes into `packages/browser/src/runtimes/runtimeManifest.ts`; commit the manifest when it changes. The WebR repository keeps only the latest build of each package, so a later run can pin newer ones. `--dry-run` only downloads, hashes and writes the manifest.
  - `uploadLatex.mjs` copies the LibrePaper wasm-latex release that `packages/browser/src/runtimes/latex/release.ts` pins: engines, formats and one tar per TeX Live package (about 5,700 files, 3.5 GB before compression). A stopped run continues from its folder. It adds three TeX workers with a higher `font_max` (`website/tools/latexWorkerPatch.mjs`), and the notices and corresponding source archive the GPL and AGPL engines require to be published beside them. `.tar`, `.fmt`, `.data` and `.json` files under `runtimes/latex/` are stored gzipped, and the Worker answers them with `content-encoding: gzip` and outside its edge cache.
- `website/_headers` sets the baseline headers on every path (`nosniff`, a strict referrer policy, a restrictive Permissions-Policy) and, on `/app/*`, `/open/*` and `/s/*`, a Content-Security-Policy: scripts only from the site (plus `wasm-unsafe-eval`), no inline script, `style-src` with `'unsafe-inline'` (decks render in a srcdoc, Plotly and core write inline styles), `worker-src` with `blob:`, `frame-ancestors 'none'`, and `connect-src` limited to the site, on `/app/*` `blob:` (the preview fetches the PDF the page built), the fixed origins the app's code fetches (metadata APIs, the preset AI providers, the template and proofing catalogs, GitHub), `api.cloudflare.com`, `dash.cloudflare.com`, `*.workers.dev` and the Helper's `ws://127.0.0.1` and `ws://localhost` ports 27183-27190. `website/__tests__/directory/headers.test.ts` checks that list against the code, so a new fetched origin must be added to `_headers`. There is no catch-all: a custom AI endpoint is not listed. `/app/sw.js` is served with `Cache-Control: no-cache`, so a new build reaches the browser. The service worker is registered by `app/registerWorker.js`, an external script the CSP allows.
- Staging: `wrangler deploy --env staging` publishes `labshelf-website-staging` on workers.dev with no custom domain, its own D1 database `labshelf-directory-staging` and the shared `labshelf-assets` bucket. Once: `npx wrangler d1 create labshelf-directory-staging`, paste its id into `env.staging.d1_databases[0].database_id` of `wrangler.jsonc` (it holds a zero placeholder), then `npx wrangler d1 migrations apply labshelf-directory-staging --env staging --remote` and `npx wrangler secret put DIRECTORY_SECRET --env staging` and `DIRECTORY_SIGNING_KEY --env staging`.
- `{"error":"unavailable"}` with 503 on the first curl means D1 is not bound or not migrated; a static-page 404 for `/api/directory/lookup` means `run_worker_first` is missing.
- Later schema changes are new files `website/migrations/000N_*.sql`, applied with the same `migrations apply` before `wrangler deploy`.
- Rotating `DIRECTORY_SIGNING_KEY` needs a relay Worker build with the new public key first; inboxes refuse forwards they cannot verify.
