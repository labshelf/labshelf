// The /open/ sign-in: Authorization Code + PKCE against Cloudflare. The verifier and state live in sessionStorage only for the
// redirect; the access token is returned to the caller and never written anywhere. A return to a relay sign-in the LabShelf app opened
// in a popup is handed back to the app instead (handBackPopupSignIn).
import { CloudflareOauthError, readAuthorizationCode, startCloudflareAuthorization } from "@labshelf/core";

const REDIRECT_URI = "https://labshelf.org/open/";
const SCOPES = "user-details.read"; // D7: no offline_access
const TOKEN_URL = "https://labshelf.org/api/oauth/token";
const VERIFIER_KEY = "labshelf.open.verifier";
const STATE_KEY = "labshelf.open.state";
const CLIENT_ID_KEY = "labshelf.open.clientId";

export async function beginSignIn(env: { storage: Storage; location: Location }): Promise<void> {
  const { url, state, verifier } = await startCloudflareAuthorization({ redirectUri: REDIRECT_URI, scopes: SCOPES });
  env.storage.setItem(VERIFIER_KEY, verifier);
  env.storage.setItem(STATE_KEY, state);
  env.storage.setItem(CLIENT_ID_KEY, new URL(url).searchParams.get("client_id") ?? "");
  env.location.assign(url);
}

function forget(storage: Storage): void {
  storage.removeItem(VERIFIER_KEY);
  storage.removeItem(STATE_KEY);
  storage.removeItem(CLIENT_ID_KEY);
}

/** The access token, or undefined when the page was not opened by a Cloudflare redirect. Throws a CloudflareOauthError on a refusal. */
export async function finishSignIn(env: { storage: Storage; location: Location; fetch: typeof fetch }): Promise<string | undefined> {
  const params = new URLSearchParams(env.location.search);
  if (!params.has("code") && !params.has("state") && !params.has("error")) { return undefined; }
  const expectedState = env.storage.getItem(STATE_KEY);
  const verifier = env.storage.getItem(VERIFIER_KEY);
  const clientId = env.storage.getItem(CLIENT_ID_KEY) ?? "";
  forget(env.storage);
  if (!expectedState || !verifier) { throw new CloudflareOauthError("state_mismatch", "no sign-in was begun in this tab"); }
  const code = readAuthorizationCode(env.location.href, expectedState);
  const body = new URLSearchParams({ grant_type: "authorization_code", client_id: clientId, code, code_verifier: verifier, redirect_uri: REDIRECT_URI });
  let response: Response;
  try {
    response = await env.fetch(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: body.toString() });
  } catch (error) {
    throw new CloudflareOauthError("unreachable", error instanceof Error ? error.message : String(error));
  }
  let parsed: unknown;
  try { parsed = await response.json(); } catch { parsed = undefined; }
  const answer = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  if (!response.ok || typeof answer["access_token"] !== "string") {
    const code = typeof answer["error"] === "string" ? answer["error"] : "bad_response";
    throw new CloudflareOauthError(code, typeof answer["error_description"] === "string" ? answer["error_description"] : `HTTP ${response.status}`);
  }
  return answer["access_token"];
}

/** The channel the app's relay sign-in listens on (packages/browser/src/relay/signIn.ts). */
const OAUTH_CHANNEL = "labshelf-oauth";
/** The prefix the app puts on the state of a sign-in it opened in a popup; this page's own states are base64url, so never carry a dot. */
const POPUP_STATE_PREFIX = "popup.";

interface HandBackChannel { postMessage(message: unknown): void; close(): void }

/**
 * When this page is the return of a popup sign-in (a `popup.` state with a code or an error), posts `{code, state}` (or `{error, state}`)
 * on BroadcastChannel 'labshelf-oauth', closes the popup and returns true. The code is never exchanged or stored here: the opener holds
 * the verifier. Returns false for any other visit, which the normal /open/ flow handles.
 */
export function handBackPopupSignIn(env: {
  location: Location;
  close(): void;
  channel?: (name: string) => HandBackChannel;
}): boolean {
  const params = new URLSearchParams(env.location.search);
  const state = params.get("state");
  const code = params.get("code");
  const error = params.get("error");
  if (!state?.startsWith(POPUP_STATE_PREFIX) || (!code && !error)) { return false; }
  const channel = (env.channel ?? ((name: string) => new BroadcastChannel(name)))(OAUTH_CHANNEL);
  channel.postMessage(code ? { code, state } : { error, state });
  channel.close();
  env.close();
  return true;
}
