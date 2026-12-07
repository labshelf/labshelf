// The /open/ entry: an alias of the app. A popup sign-in return is handed back first, a Cloudflare Mirror return is exchanged, then the page forwards to /app/.
import { formatError } from "@labshelf/core";

import { APP_URL, forwardOpen } from "./open/forward.js";

const main = document.getElementById("open-main");

/** A return that could not be finished is shown with a way on to the app, and no longer replayable by a reload. */
function showFailure(error: unknown): void {
  window.history.replaceState(null, "", window.location.pathname);
  if (!main) { return; }
  const text = document.createElement("p");
  text.textContent = formatError(error);
  const link = document.createElement("a");
  link.href = APP_URL;
  link.textContent = "Open LabShelf";
  main.replaceChildren(text, link);
}

forwardOpen({ location: window.location, storage: window.sessionStorage, fetch: window.fetch.bind(window), close: () => { window.close(); } })
  .catch(showFailure);
