// Asks for the library location before the page can be used: the gate (a picked folder, the Helper's steps, the owner's Cloudflare
// Mirror, the trial) and the
// prompt to reopen a picked folder after a restart.
import { formatError, type ILogger, type IconName, type StoredSecret } from "@labshelf/core";
import type { SiteHelperStatus } from "@labshelf/core/helper";
import { pickQuickEntry, renderElement, renderInlineCode, showToast } from "@labshelf/core/dom";
import { createHelperDownloadUrl } from "../../helper/setup";
import { readSiteHelper } from "../../helper/client";
import type { SiteHelper } from "../../helper/siteHelper";
import { readPlatformInfo } from "../../platform/platformInfo";
import { runsOnSite } from "../../platform/extensionPort";
import { RelaySignInCancelledError, signInInPopup } from "../../relay/signIn";
import { openBrowserRelayAccountStore } from "../../relay/account";
import { CLOUD_SETUP_EXPLANATION, CLOUD_SETUP_PROGRESS, createSiteCloudSetupDeps, keepSignInTokens, setUpCloudLibrary } from "../../relay/cloudSetup";
import { openRemoteLibrary, type OpenState } from "../../remoteLibrary/mirrorClient";
import { createMirrorFileSystem } from "../../remoteLibrary/mirrorFileSystem";
import { attachPickedDir, openMirrorLibrary, readLibraryLocation, refreshFromFiles, type LibraryLocation } from "../libraryFileSystem";
import { askFolderPermission, readFolderPermission, readPickedDir } from "../pickedDir";
import { canPickFolder, canUseHelper, canUseTrial, describeSourceReason, pickLibraryFolder, refreshLibraryLocation, startTrial, type BrowserSource } from "./location";
import { createBannerShell, markGate, setButton } from "./shell";

type NoSource = Extract<BrowserSource, { kind: "none" }>;

const HELPER_PROBLEMS: Partial<Record<SiteHelperStatus, string>> = {
  absent: "LabShelf Helper did not answer. Install it or start it, then try again.",
  unpaired: "LabShelf Helper is not paired with this browser yet.",
  refused: "LabShelf Helper refused the pairing, or the browser blocked labshelf.org from reaching apps on this device.",
  outdated: "This LabShelf Helper is too old for the site. Install the latest version.",
};

/** Connects to the paired Helper, starting it through labshelf:// and pairing first when needed; throws with the reason when it is not ready. */
export async function connectSiteHelper(site: SiteHelper = readSiteHelper()): Promise<void> {
  let status = await site.client.connect();
  if (status === "absent") status = await site.launch();
  if (status === "unpaired") status = await site.client.pair();
  if (status !== "ready") throw new Error(HELPER_PROBLEMS[status] ?? `LabShelf Helper is not ready (${status}).`);
}

const MIRROR_BUTTON = "Use LabShelf with Cloudflare";
const RELAY_SETUP_AGAIN = "LabShelf sets up a new relay in your Cloudflare account for the library that is still there. Nothing of the library changes.";

const MIRROR_PROBLEMS: Record<Exclude<OpenState["kind"], "ready" | "failed" | "unreachable">, string> = {
  off: "Remote access is off. Turn it on in the Account tab of LabShelf on your computer.",
  other_account: "This Cloudflare account is not the one your library's Remote access uses.",
  not_registered: `This Cloudflare account has no LabShelf library yet. Choose "${MIRROR_BUTTON}" to set one up in it, or turn on Remote access in the Account tab of LabShelf on your computer (VS Code or the browser extension) to open your computer's library here.`,
};

/** A token slot that lives in this closure only: the Mirror sign-in is never written to storage (contract). */
function memorySecret(): StoredSecret {
  let value: string | undefined;
  return { get: async () => value, store: async (next) => { value = next; }, delete: async () => { value = undefined; } };
}

// PLATFORM: a detached window.fetch throws "Illegal invocation" in Chrome.
const fetchNow: typeof fetch = (input, init) => globalThis.fetch(input, init);

const REPAIR_URL = "https://labshelf.org/api/relay/repair";
const RELAY_UNREACHABLE = "Your LabShelf relay cannot be reached right now. Try again in a few minutes.";
const RELAY_MISSING = "Your library's relay is no longer in your Cloudflare account. If your library lives only in Cloudflare, sign in again "
  + `with "Use LabShelf with Cloudflare" to set it up again. If LabShelf on your computer keeps it, open LabShelf there (VS Code or the `
  + "browser extension): it sets up a new relay by itself. Then try again.";

/** The repair endpoint found no relay Worker in the account; a site that set the library up can deploy a new one (cloudSetup.ts). */
class RelayMissingError extends Error {
  override readonly name = "RelayMissingError";
  constructor() { super(RELAY_MISSING); }
}
const RELAY_NOT_SERVED = "LabShelf turned your relay back on, but Cloudflare is not serving it yet. Try again in a minute.";
/** Cloudflare takes seconds to serve a re-enabled workers.dev address: 30 tries, 3 s apart. */
const RETRY_EVERY_MS = 3000;
const RETRY_TRIES = 30;

export interface MirrorRepairDeps { fetch: typeof fetch; sleep(ms: number): Promise<void> }

/** The repair endpoint's answer for the signed-in owner; any failure of the call reads as "unavailable". */
async function askRelayRepair(accessToken: string, doFetch: typeof fetch): Promise<string> {
  try {
    const response = await doFetch(REPAIR_URL, { method: "POST", headers: { authorization: `Bearer ${accessToken}` } });
    const answer: unknown = response.ok ? await response.json() : undefined;
    const state = typeof answer === "object" && answer !== null ? (answer as { state?: unknown }).state : undefined;
    return typeof state === "string" ? state : "unavailable";
  } catch {
    return "unavailable";
  }
}

/**
 * Opens the Mirror; when the relay does not answer, asks the site to turn its workers.dev address back on and waits for it to serve. Returns
 * the first state that is not "unreachable"; throws the owner-facing message when the relay cannot be brought back. SECURITY: the token
 * goes only to the repair call and the log never carries it.
 */
export async function openMirrorRepairing(
  accessToken: string, logger: ILogger, deps: MirrorRepairDeps = { fetch: fetchNow, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) },
): Promise<OpenState> {
  let state = await openRemoteLibrary(accessToken, { fetch: deps.fetch });
  if (state.kind !== "unreachable") return state;
  const repaired = await askRelayRepair(accessToken, deps.fetch);
  if (repaired === "missing") throw new RelayMissingError();
  if (repaired !== "reEnabled") throw new Error(RELAY_UNREACHABLE);
  await logger.log("INFO", "library.libraryLocation", "Turned the relay's address back on");
  for (let attempt = 0; attempt < RETRY_TRIES && state.kind === "unreachable"; attempt += 1) {
    await deps.sleep(RETRY_EVERY_MS);
    state = await openRemoteLibrary(accessToken, { fetch: deps.fetch });
  }
  if (state.kind === "unreachable") throw new Error(RELAY_NOT_SERVED);
  return state;
}

/** Opens the Mirror an access token reaches and makes it this page's library: the part the sign-in button and the /open/ handoff share. */
async function openMirrorWithToken(accessToken: string, logger: ILogger): Promise<LibraryLocation> {
  return openMirrorState(await openMirrorRepairing(accessToken, logger), logger);
}

async function openMirrorState(state: OpenState, logger: ILogger): Promise<LibraryLocation> {
  if (state.kind === "failed") throw new Error(state.message);
  // openMirrorRepairing throws instead of answering "unreachable"; the check narrows the type.
  if (state.kind === "unreachable") throw new Error(RELAY_UNREACHABLE);
  if (state.kind !== "ready") throw new Error(MIRROR_PROBLEMS[state.kind]);
  const fs = await createMirrorFileSystem(await state.client.index(), state.client);
  // Waiting writes go out when the page is hidden, as on /open/.
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") void fs.flush(); });
  const source = await openMirrorLibrary({ workerUrl: state.workerUrl, fs });
  await logger.log("INFO", "library.libraryLocation", "Mirror opened", { workerUrl: state.workerUrl, cloudPrimary: state.cloudPrimary });
  return source;
}

/**
 * The Mirror opened, or an account the setup may run in, whose sign-in (the tokens as stored, in memory only) it may keep: one with no
 * LabShelf yet, or one whose relay is gone while this site holds the account it set up (the setup puts a new relay on the same library).
 */
type MirrorSignIn = { kind: "opened"; location: LibraryLocation } | { kind: "notRegistered" | "relayMissing"; tokens: string; accessToken: string };
type SetupSignIn = Exclude<MirrorSignIn, { kind: "opened" }>;

/**
 * Signs in to Cloudflare in a popup, opens the owner's Mirror and makes it this page's library. The tokens stay in memory, so a
 * reload asks to sign in again; nothing of the Mirror is kept offline. Needs a click (the popup).
 */
async function openCloudflareMirror(logger: ILogger, signal?: AbortSignal): Promise<MirrorSignIn> {
  const tokens = memorySecret();
  await signInInPopup({ store: { tokens }, fetch: fetchNow, logger, signal });
  const raw = (await tokens.get()) ?? "{}";
  await tokens.delete();
  const stored = JSON.parse(raw) as { accessToken?: unknown };
  if (typeof stored.accessToken !== "string") throw new Error("Cloudflare did not return a sign-in.");
  let state: OpenState;
  try {
    state = await openMirrorRepairing(stored.accessToken, logger);
  } catch (err) {
    // Only an account this site set up is known to be a library that lives in Cloudflare alone; a computer's library is repaired there.
    if (err instanceof RelayMissingError && runsOnSite() && await openBrowserRelayAccountStore(logger).get()) {
      return { kind: "relayMissing", tokens: raw, accessToken: stored.accessToken };
    }
    throw err;
  }
  if (state.kind === "not_registered") return { kind: "notRegistered", tokens: raw, accessToken: stored.accessToken };
  return { kind: "opened", location: await openMirrorState(state, logger) };
}

async function chooseCloudflareAccount(accounts: readonly { id: string; name: string }[]): Promise<string | undefined> {
  return pickQuickEntry(accounts.map((account) => ({ label: account.name, description: account.id, icon: "cloud" as const, value: account.id })), {
    title: "Use LabShelf with Cloudflare", placeholder: "Account to set up your library in",
  });
}

/**
 * Sets up a cloud library in the signed-in account and opens it; undefined when the owner cancelled at the account choice. Only now the
 * sign-in is kept, in the site's relay account store, so the site keeps the Workers current at later visits.
 */
async function setUpCloudMirror(signIn: SetupSignIn, logger: ILogger, progress: (text: string) => void): Promise<LibraryLocation | undefined> {
  await keepSignInTokens(signIn.tokens);
  const relayUrl = await setUpCloudLibrary(createSiteCloudSetupDeps({
    logger, chooseAccount: chooseCloudflareAccount, progress: (step) => progress(CLOUD_SETUP_PROGRESS[step]),
  }));
  if (relayUrl === undefined) return undefined;
  return openMirrorWithToken(signIn.accessToken, logger);
}

/** The sessionStorage key /open/ leaves the Mirror's access token under (website/src/open/forward.ts MIRROR_TOKEN_KEY; the app cannot import the site). */
export const MIRROR_HANDOFF_TOKEN_KEY = "labshelf.open.mirrorToken";

/** What the app did with the Mirror /open/ handed over: nothing to open, the Mirror now the library, or the reason it could not open. */
export type MirrorHandoff = { kind: "none" } | { kind: "opened"; location: LibraryLocation } | { kind: "failed"; message: string };

export interface MirrorHandoffEnv {
  location: Pick<Location, "href">;
  storage: Pick<Storage, "getItem" | "removeItem">;
  history: Pick<History, "state" | "replaceState">;
}

/**
 * Opens the Mirror /open/ handed over: only when the address says `?source=mirror`, the token is read once and removed (even when opening
 * fails; it is never written anywhere else), the query leaves the address, and the Mirror becomes the library like the gate's Mirror button.
 * No token leaves the gate to show; a failure is returned as its message for the gate to show.
 */
export async function openHandedOverMirror(logger: ILogger, env: MirrorHandoffEnv = { location, storage: sessionStorage, history }): Promise<MirrorHandoff> {
  const url = new URL(env.location.href);
  if (url.searchParams.get("source") !== "mirror") return { kind: "none" };
  const token = env.storage.getItem(MIRROR_HANDOFF_TOKEN_KEY);
  env.storage.removeItem(MIRROR_HANDOFF_TOKEN_KEY);
  url.searchParams.delete("source");
  env.history.replaceState(env.history.state, "", url.pathname + url.search + url.hash);
  if (token === null || token === "") return { kind: "none" };
  try {
    return { kind: "opened", location: await openMirrorWithToken(token, logger) };
  } catch (err) {
    await logger.error("library.libraryLocation", err, { action: "open handed-over Mirror" });
    return { kind: "failed", message: formatError(err) };
  }
}

const helperDownloadUrl = (): string => createHelperDownloadUrl(readPlatformInfo(navigator).os);

/** Renders into `host` only while the picked folder lacks permission; `onGranted` runs once the records are rebuilt. */
async function showFolderAccess(host: HTMLElement, logger: ILogger, onGranted: () => void): Promise<void> {
  const handle = await readPickedDir();
  if (!handle || (await readFolderPermission(handle)) === "granted") return;
  const { root, text } = createBannerShell("warn", "warning");
  markGate(root, "Library folder access");
  const allow = renderElement("button", { class: "ls-btn ls-btn-primary", type: "button" });
  // PLATFORM: the permission prompt needs this click as its user gesture.
  setButton(allow, "folder", "Reopen folder", false);
  allow.addEventListener("click", () => void (async () => {
    setButton(allow, "folder", "Reopen folder", true);
    try {
      if (await askFolderPermission(handle)) {
        host.replaceChildren();
        await refreshFromFiles(logger);
        onGranted();
        return;
      }
      showToast("LabShelf still may not use the folder.", "error");
    } catch (err) {
      await logger.error("library.libraryLocation", err, { action: "reopen folder", folder: handle.name });
      showToast(formatError(err), "error");
    }
    setButton(allow, "folder", "Reopen folder", false);
  })());
  text.append(
    "LabShelf needs your permission to use the library folder ", renderInlineCode(handle.name), " again.",
    renderElement("div", { class: "lsrc-reason", text: "The browser asks again after it restarts, unless you let it allow LabShelf on every visit." }),
    renderElement("div", { class: "lsrc-actions" }, allow),
  );
  host.replaceChildren(root);
  setGated(true);
}

export interface SourceBannerOptions {
  logger: ILogger;
  /** Runs once the library has a location (a folder by a re-check, a pick, the Helper or granted access, or the trial); the gate is already gone. */
  onFolder(): void;
  /** Given where a folder picker cannot run (the popup closes when it opens): the gate's main button opens the library page instead. */
  openLibrary?: () => void;
  /** Why the Mirror /open/ handed over did not open; the gate shows it above the choices. */
  notice?: string;
}

/** While set on the body, the page shows only the gate; each page's CSS hides the rest. */
const GATED_CLASS = "lsrc-gated";

function setGated(gated: boolean): void {
  document.body.classList.toggle(GATED_CLASS, gated);
}

/** The other way to a folder, below the main button: connect an app that already has one, then re-check. */
function renderAlternative(pickable: boolean, check: HTMLButtonElement): HTMLElement {
  const lines: HTMLElement[] = [];
  if (!pickable) {
    const download = renderElement("a", { href: helperDownloadUrl(), target: "_blank", rel: "noopener", text: "LabShelf Helper" });
    lines.push(renderElement("p", {}, "This browser cannot open folders on its own. Install ", download, ", then check again."));
  }
  lines.push(renderElement("p", {}, "Already use LabShelf in VS Code? Run ", renderElement("strong", { text: "LabShelf: Connect the Browser" }), " from the Command Palette, then check again."));
  return renderElement("div", { class: "lsrc-alt" }, ...lines, check);
}

/**
 * Blocks the page until the library has a location: a folder, or on the site the trial chosen on purpose; a page with none never
 * writes into the trial store unasked. Renders nothing until the first location check ends, and nothing once there is a location.
 */
export function mountSourceBanner(host: HTMLElement, options: SourceBannerOptions): void {
  const toLocation = (source: LibraryLocation): void => {
    if (source.kind === "none") return render(source);
    host.replaceChildren();
    setGated(false);
    options.onFolder();
  };
  const actionButton = (glyph: IconName, label: string, step: () => Promise<LibraryLocation | undefined>, primary = true): HTMLButtonElement => {
    const button = renderElement("button", { class: `ls-btn ${primary ? "ls-btn-primary" : "ls-btn-ghost"}`, type: "button" });
    setButton(button, glyph, label, false);
    button.addEventListener("click", () => void run(button, glyph, label, step));
    return button;
  };
  const mainButton = (): HTMLButtonElement => {
    const { openLibrary } = options;
    if (!openLibrary) return actionButton("folder", "Choose a folder", () => pickLibraryFolder(options.logger));
    const button = renderElement("button", { class: "ls-btn ls-btn-primary", type: "button" });
    setButton(button, "folder", "Open LabShelf to choose a folder", false);
    button.addEventListener("click", () => openLibrary());
    return button;
  };
  // The page cannot tell when the Cloudflare tab is closed (signIn.ts waitForHandBack), so while the sign-in waits the button stays
  // clickable and cancels it.
  // Shown in the gate when the signed-in account has no LabShelf yet: what the setup creates, then its progress; back redraws the gate.
  const setupStep = (signIn: SetupSignIn, back: () => void): void => {
    const missing = signIn.kind === "relayMissing";
    const { root, text } = createBannerShell("neutral", "cloud");
    markGate(root, missing ? "Set up your library's relay again" : "Set up LabShelf in your Cloudflare account");
    const status = renderElement("div", { class: "lsrc-reason", role: "status" });
    const start = renderElement("button", { class: "ls-btn ls-btn-primary", type: "button" });
    const cancel = renderElement("button", { class: "ls-btn ls-btn-ghost", type: "button" });
    setButton(start, "cloud", "Set up my library", false);
    setButton(cancel, "close", "Cancel", false);
    cancel.addEventListener("click", () => back());
    start.addEventListener("click", () => void (async () => {
      setButton(start, "cloud", "Set up my library", true);
      cancel.disabled = true;
      try {
        const next = await setUpCloudMirror(signIn, options.logger, (line) => { status.textContent = line; });
        if (next) return toLocation(next);
      } catch (err) {
        await options.logger.error("library.libraryLocation", err, { action: "set up the cloud library" });
        showToast(`LabShelf could not set up your library: ${formatError(err)}`, "error");
      }
      back();
    })());
    text.append(
      renderElement("div", { class: "lsrc-title", text: missing ? "Your library's relay is gone from Cloudflare" : "This Cloudflare account has no LabShelf library yet" }),
      renderElement("div", { class: "lsrc-reason", text: missing ? RELAY_SETUP_AGAIN : CLOUD_SETUP_EXPLANATION }),
      renderElement("div", { class: "lsrc-reason", text: "Setting it up takes a minute, or a few on a new Cloudflare account. Keep this page open." }),
      status,
      renderElement("div", { class: "lsrc-actions" }, start, cancel),
    );
    host.replaceChildren(root);
    setGated(true);
  };
  const mirrorButton = (back: () => void): HTMLButtonElement => {
    const button = renderElement("button", { class: "ls-btn ls-btn-ghost", type: "button" });
    const idle = (): void => setButton(button, "cloud", MIRROR_BUTTON, false);
    let waiting: AbortController | undefined;
    idle();
    button.addEventListener("click", () => void (async () => {
      if (waiting) { waiting.abort(); return; }
      const controller = new AbortController();
      waiting = controller;
      // Shown busy (spinning) but left enabled: the click cancels.
      setButton(button, "cloud", "Cancel Cloudflare sign-in", true);
      button.disabled = false;
      try {
        const next = await openCloudflareMirror(options.logger, controller.signal);
        waiting = undefined;
        if (next.kind !== "opened") return setupStep(next, back);
        return toLocation(next.location);
      } catch (err) {
        if (!(err instanceof RelaySignInCancelledError)) {
          await options.logger.error("library.libraryLocation", err, { action: MIRROR_BUTTON });
          showToast(formatError(err), "error");
        }
      }
      waiting = undefined;
      idle();
    })());
    return button;
  };
  const trialButton = (): HTMLButtonElement => actionButton("play", "Try without installing", () => startTrial(options.logger), false);
  const helperSteps = (): HTMLElement => {
    // The site Helper is built on the first click, not when the gate draws.
    const install = renderElement("a", { class: "ls-btn ls-btn-primary", href: helperDownloadUrl(), target: "_blank", rel: "noopener" });
    setButton(install as unknown as HTMLButtonElement, "download", "Install the Helper", false);
    const start = actionButton("refresh", "Start the Helper", async () => {
      if ((await readSiteHelper().launch()) === "absent") throw new Error(HELPER_PROBLEMS.absent);
      return undefined;
    }, false);
    const pair = actionButton("link", "Pair with the Helper", async () => {
      await connectSiteHelper();
      showToast("LabShelf Helper is paired with this browser.", "ok");
      return undefined;
    });
    const choose = actionButton("folder", "Choose a folder", async () => {
      await connectSiteHelper();
      return (await readSiteHelper().addFolder()) ? attachPickedDir() : undefined;
    });
    const step = (title: string, detail: string, ...actions: HTMLElement[]): HTMLElement =>
      renderElement("li", {}, renderElement("div", { class: "lsrc-step-title", text: title }),
        renderElement("div", { class: "lsrc-reason", text: detail }), renderElement("div", { class: "lsrc-actions" }, ...actions));
    return renderElement("ol", { class: "lsrc-steps" },
      step("Install LabShelf Helper", "This browser cannot open folders on its own; the Helper, a small app on this computer, serves one to it.", install, start),
      step("Pair this browser", "The browser asks to let labshelf.org reach apps on this device: allow it. If it was blocked, allow it again in the site settings (the icon left of the address).", pair),
      step("Choose a folder", "Pick the library folder in the Helper's dialog.", choose));
  };
  const render = (source: NoSource): void => {
    const { root, text } = createBannerShell("neutral", "folder");
    markGate(root, "Choose where the library lives");
    const site = runsOnSite();
    const pickable = canPickFolder() || options.openLibrary !== undefined;
    const viaHelper = site && !pickable && canUseHelper();
    text.append(
      renderElement("div", { class: "lsrc-title", text: "Choose a folder for your library" }),
      renderElement("div", { class: "lsrc-reason", text: "LabShelf keeps your papers and notes as plain files in a folder on this computer." }),
    );
    // "not-chosen" only says no folder is chosen yet, which the text above already says.
    if (source.reason !== "not-chosen") text.append(renderElement("div", { class: "lsrc-reason", text: describeSourceReason(source) }));
    if (options.notice) text.append(renderElement("div", { class: "lsrc-reason", text: options.notice }));
    if (viaHelper) text.append(helperSteps());
    else if (pickable) text.append(renderElement("div", { class: "lsrc-actions" }, mainButton()));
    if (site) {
      text.append(renderElement("div", { class: "lsrc-alt" },
        renderElement("p", { text: "Or keep your library in your own Cloudflare account and use it from any browser. If LabShelf on your computer already mirrors its library there, this opens it." }),
        mirrorButton(() => render(source))));
    }
    if (canUseTrial()) {
      text.append(renderElement("div", { class: "lsrc-alt" },
        renderElement("p", { text: "Or try LabShelf first: a few papers and projects kept in this browser, which you can move to a folder later." }),
        trialButton()));
    }
    if (!site) {
      const check = actionButton("refresh", "Check again", () => refreshLibraryLocation(options.logger), false);
      check.classList.add("lsrc-check");
      text.append(renderAlternative(pickable, check));
    }
    host.replaceChildren(root);
    setGated(true);
  };
  const run = async (button: HTMLButtonElement, glyph: IconName, label: string, step: () => Promise<LibraryLocation | undefined>): Promise<void> => {
    setButton(button, glyph, label, true);
    try {
      const next = await step();
      if (next) return toLocation(next);
    } catch (err) {
      await options.logger.error("library.libraryLocation", err, { action: label });
      showToast(formatError(err), "error");
    }
    setButton(button, glyph, label, false);
  };
  readLibraryLocation().then(async (source) => {
    if (source.kind === "none") render(source);
    else if (source.kind === "folder" && source.via === "picked") await showFolderAccess(host, options.logger, () => { setGated(false); options.onFolder(); });
  }).catch((err: unknown) => options.logger.error("library.libraryLocation", err));
}
