// Signs the owner in to Cloudflare and stores the tokens it yields: in the extension through a tab that reaches the loopback redirect,
// on the website through a popup that returns to https://labshelf.org/open/, which hands the code back on BroadcastChannel 'labshelf-oauth'.
// PLATFORM: in the extension Cloudflare accepts only the registered loopback redirect, so the page reads the failed navigation's URL
// from tabs.onUpdated; nothing needs to listen on the port, and a VS Code loopback that gets it first rejects it on state.
// PLATFORM: a BroadcastChannel reaches only its own origin, so the popup hand-back serves the website (labshelf.org/app/) and not the
// extension's pages; the website has no tabs.onUpdated to watch a tab with.
import {
  CLOUDFLARE_REDIRECT_URI, CloudflareOauthError, fetchCloudflareTokens, formatError, readAuthorizationCode, startCloudflareAuthorization,
  writeCloudflareTokens, type ILogger, type RelayAccountStore,
} from "@labshelf/core";
import { askDialog } from "@labshelf/core/dom";
import type { Tabs } from "webextension-polyfill";
import { bx } from "../platform";
import { runsOnSite } from "../platform/extensionPort";

const LOG_MODULE = "relay";
const TIMEOUT_MS = 10 * 60_000;
const TIMEOUT_MESSAGE = "the Cloudflare sign-in did not come back within 10 minutes";
const redirect = new URL(CLOUDFLARE_REDIRECT_URI);

/** Registered for the client alongside the loopback; /open/ hands a popup's code back to the opener. */
const SITE_REDIRECT_URI = "https://labshelf.org/open/";
/** The website's code-exchange proxy: Cloudflare's token endpoint sends no CORS header. */
const SITE_TOKEN_URL = "https://labshelf.org/api/oauth/token";
const OAUTH_CHANNEL = "labshelf-oauth";
const POPUP_STATE_PREFIX = "popup.";
const POPUP_FEATURES = "popup,width=520,height=720";
const POPUP_POLL_MS = 500;
/** /open/ posts and then closes, so a popup seen closed may still have a message on its way. */
const POPUP_CLOSED_GRACE_MS = 1_500;

export class RelaySignInCancelledError extends Error {
  override readonly name = "RelaySignInCancelledError";
  constructor() { super("the Cloudflare sign-in was cancelled"); }
}

function isRedirect(url: string | undefined): url is string {
  if (!url || !URL.canParse(url)) { return false; }
  const parsed = new URL(url);
  return parsed.origin === redirect.origin && parsed.pathname === redirect.pathname;
}

/** Resolves with the redirect URL the tab reached; rejects on close, abort or timeout. */
function watchRedirectTab(tabId: number, logger: ILogger, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const finish = (userClosed: boolean): void => {
      bx.tabs.onUpdated.removeListener(onUpdated);
      bx.tabs.onRemoved.removeListener(onRemoved);
      signal?.removeEventListener("abort", onAbort);
      clearTimeout(timer);
      if (userClosed) { return; }
      bx.tabs.remove(tabId).catch((error: unknown) => logger.log("WARN", LOG_MODULE, "Could not close the Cloudflare sign-in tab", {
        tabId, error: formatError(error),
      }));
    };
    const onUpdated = (id: number, change: Tabs.OnUpdatedChangeInfoType, tab: Tabs.Tab): void => {
      const url = change.url ?? tab.url;
      if (id !== tabId || !isRedirect(url)) { return; }
      finish(false);
      resolve(url);
    };
    const onRemoved = (id: number): void => {
      if (id !== tabId) { return; }
      finish(true);
      reject(new RelaySignInCancelledError());
    };
    const onAbort = (): void => { finish(false); reject(new RelaySignInCancelledError()); };
    const timer = setTimeout(() => {
      finish(false);
      reject(new Error(TIMEOUT_MESSAGE));
    }, TIMEOUT_MS);
    bx.tabs.onUpdated.addListener(onUpdated);
    bx.tabs.onRemoved.addListener(onRemoved);
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export interface SignInInTabOptions {
  /** Only the Cloudflare token slot is written; the account store's other slots are not touched. */
  store: Pick<RelayAccountStore, "tokens">;
  fetch: typeof fetch;
  logger: ILogger;
  signal?: AbortSignal | undefined;
}

async function logFailure(logger: ILogger, error: unknown, step: string): Promise<void> {
  if (error instanceof RelaySignInCancelledError) {
    await logger.log("INFO", LOG_MODULE, "The Cloudflare sign-in was cancelled");
  } else {
    await logger.error(LOG_MODULE, error, { step });
  }
}

export async function signInInTab({ store, fetch, logger, signal }: SignInInTabOptions): Promise<void> {
  // PLATFORM: the verifier and state live only in this closure; a page reload drops them, so the owner starts again.
  const { url, state, verifier } = await startCloudflareAuthorization();
  await logger.log("INFO", LOG_MODULE, "Started the Cloudflare sign-in in a tab");
  try {
    const tab = await bx.tabs.create({ url });
    if (tab.id === undefined) { throw new Error("the browser opened the Cloudflare sign-in tab without an id"); }
    const redirectUrl = await watchRedirectTab(tab.id, logger, signal);
    const code = readAuthorizationCode(redirectUrl, state);
    const tokens = await fetchCloudflareTokens({ code, verifier, fetch, logger, now: Date.now });
    await writeCloudflareTokens(store.tokens, tokens);
    await logger.log("INFO", LOG_MODULE, "Signed in to Cloudflare");
  } catch (error) {
    await logFailure(logger, error, "cloudflare sign-in in a tab");
    throw error;
  }
}

/** The part of a window.open result the sign-in uses. */
interface PopupWindowLike { readonly closed: boolean; close(): void }
/** The part of a BroadcastChannel the sign-in uses. */
interface OAuthChannelLike { onmessage: ((event: { data: unknown }) => void) | null; close(): void }

/** What the popup sign-in reaches the page through; tests replace them. */
export interface PopupSignInDeps {
  /** Opens the consent URL in a popup; null when the browser blocked it. */
  open(url: string): PopupWindowLike | null;
  channel(name: string): OAuthChannelLike;
  /** Asks the owner to open the blocked popup from a click; resolves false when the owner declines. */
  askToOpen(): Promise<boolean>;
}

const pageDeps: PopupSignInDeps = {
  open: (url) => window.open(url, "labshelf-cloudflare-sign-in", POPUP_FEATURES),
  channel: (name) => new BroadcastChannel(name) as unknown as OAuthChannelLike,
  // INVARIANT: the dialog resolves inside the button's click, so the popup opened right after keeps the user gesture.
  askToOpen: () => askDialog("Sign in to Cloudflare", "The browser blocked the Cloudflare sign-in window. Open it from here.", "Sign in"),
};

interface SignInInPopupOptions extends SignInInTabOptions {
  popup?: Partial<PopupSignInDeps> | undefined;
}

type HandBack = { code: string } | { error: string; detail: string };

/** Reads a hand-back message for `state`; undefined for any other message, which is ignored. */
function readHandBack(data: unknown, state: string): HandBack | undefined {
  if (typeof data !== "object" || data === null) { return undefined; }
  const message = data as Record<string, unknown>;
  if (message["state"] !== state) { return undefined; }
  if (typeof message["code"] === "string" && message["code"]) { return { code: message["code"] }; }
  if (typeof message["error"] === "string" && message["error"]) {
    const description = message["error_description"];
    return { error: message["error"], detail: typeof description === "string" ? description : "refused at Cloudflare" };
  }
  return undefined;
}

/** Resolves with the code /open/ hands back for `state`; rejects on a refusal, a closed popup, abort or timeout. */
function waitForHandBack(popup: PopupWindowLike, channel: OAuthChannelLike, state: string, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    let grace: ReturnType<typeof setTimeout> | undefined;
    const finish = (closePopup: boolean): void => {
      channel.onmessage = null;
      channel.close();
      clearInterval(poll);
      clearTimeout(timer);
      clearTimeout(grace);
      signal?.removeEventListener("abort", onAbort);
      if (closePopup && !popup.closed) { popup.close(); }
    };
    channel.onmessage = (event) => {
      const handBack = readHandBack(event.data, state);
      if (!handBack) { return; }
      finish(true);
      if ("code" in handBack) { resolve(handBack.code); } else { reject(new CloudflareOauthError(handBack.error, handBack.detail)); }
    };
    const onAbort = (): void => { finish(true); reject(new RelaySignInCancelledError()); };
    const poll = setInterval(() => {
      if (!popup.closed || grace !== undefined) { return; }
      grace = setTimeout(() => { finish(false); reject(new RelaySignInCancelledError()); }, POPUP_CLOSED_GRACE_MS);
    }, POPUP_POLL_MS);
    const timer = setTimeout(() => { finish(true); reject(new Error(TIMEOUT_MESSAGE)); }, TIMEOUT_MS);
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** The website's sign-in: a popup to Cloudflare that returns to /open/, the code handed back on 'labshelf-oauth', exchanged through the proxy. */
export async function signInInPopup({ store, fetch, logger, signal, popup: overrides }: SignInInPopupOptions): Promise<void> {
  const deps: PopupSignInDeps = { ...pageDeps, ...overrides };
  // SECURITY: the verifier stays in this closure; /open/ sees only the code and the state, and never exchanges a popup code.
  const authorization = await startCloudflareAuthorization({ redirectUri: SITE_REDIRECT_URI });
  const state = `${POPUP_STATE_PREFIX}${authorization.state}`;
  const consent = new URL(authorization.url);
  consent.searchParams.set("state", state);
  await logger.log("INFO", LOG_MODULE, "Started the Cloudflare sign-in in a popup");
  // The channel listens before the popup opens, so no hand-back can come before it.
  const channel = deps.channel(OAUTH_CHANNEL);
  try {
    let popup = deps.open(consent.href);
    if (!popup) {
      await logger.log("INFO", LOG_MODULE, "The browser blocked the Cloudflare sign-in popup; asking for a click");
      if (await deps.askToOpen()) { popup = deps.open(consent.href); }
      if (!popup) { channel.close(); throw new RelaySignInCancelledError(); }
    }
    const code = await waitForHandBack(popup, channel, state, signal);
    const tokens = await fetchCloudflareTokens({
      code, verifier: authorization.verifier, fetch, logger, now: Date.now, redirectUri: SITE_REDIRECT_URI, tokenUrl: SITE_TOKEN_URL,
    });
    await writeCloudflareTokens(store.tokens, tokens);
    await logger.log("INFO", LOG_MODULE, "Signed in to Cloudflare");
  } catch (error) {
    await logFailure(logger, error, "cloudflare sign-in in a popup");
    throw error;
  }
}

/** Signs in the way the platform allows: a watched tab in the extension, the popup on the website. */
export function signIn(options: SignInInPopupOptions): Promise<void> {
  return runsOnSite() ? signInInPopup(options) : signInInTab(options);
}
