// Asks once, after successful builds on a few different days, for a review on the marketplace the editor installs from.
import * as vscode from "vscode";

const DAYS_KEY = "labshelf.ratingPrompt.buildDays";
const LAST_DAY_KEY = "labshelf.ratingPrompt.lastBuildDay";
const SHOWN_KEY = "labshelf.ratingPrompt.shown";
/** Days, not builds: live Typst compiles succeed on every pause in typing, so a build count fills up in minutes. */
const DAY_THRESHOLD = 3;

const MESSAGE = "Enjoying LabShelf? A short review helps other researchers find free, decentralized software like it.";
const BUTTON = "Leave a Review";

const MARKETPLACE_REVIEWS = "https://marketplace.visualstudio.com/items?itemName=LabShelf.labshelf&ssr=false#review-details";
const OPEN_VSX_REVIEWS = "https://open-vsx.org/extension/LabShelf/labshelf/reviews";

/** Where reviews go: VS Code installs from the Marketplace, every fork (Cursor, Windsurf, VSCodium) from Open VSX. */
export function reviewUrl(uriScheme: string): string {
  return uriScheme === "vscode" || uriScheme === "vscode-insiders" ? MARKETPLACE_REVIEWS : OPEN_VSX_REVIEWS;
}

export interface RatingPromptHost {
  env: Pick<typeof vscode.env, "uriScheme" | "openExternal">;
  window: Pick<typeof vscode.window, "showInformationMessage">;
  /** The local calendar day, as YYYY-MM-DD. */
  today?: () => string;
}

function localDay(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** Records a successful build and, on the third day with one, shows the review prompt; it never shows again and stops counting. */
export async function countSuccessfulBuild(state: vscode.Memento, host: RatingPromptHost = vscode): Promise<void> {
  if (state.get<boolean>(SHOWN_KEY, false)) { return; }
  const day = (host.today ?? localDay)();
  if (state.get<string>(LAST_DAY_KEY) === day) { return; }
  const days = state.get<number>(DAYS_KEY, 0) + 1;
  if (days < DAY_THRESHOLD) {
    await state.update(DAYS_KEY, days);
    await state.update(LAST_DAY_KEY, day);
    return;
  }
  // INVARIANT: the flag is stored before the message appears, so a dismissed or ignored prompt is never asked again.
  await state.update(SHOWN_KEY, true);
  const choice = await host.window.showInformationMessage(MESSAGE, BUTTON);
  if (choice === BUTTON) { await host.env.openExternal(vscode.Uri.parse(reviewUrl(host.env.uriScheme))); }
}
