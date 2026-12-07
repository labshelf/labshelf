// The extension's content script on https://labshelf.org/app/*: starts the bridge. Kept apart from siteBridge.ts so that
// importing the bridge (tests, the site app's bundle) never starts it as a side effect.
import { bx } from "../platform/bx";
import { SITE_ORIGIN } from "@labshelf/core/helper";
import { startSiteBridge, type SiteBridgeDeps } from "./siteBridge";

if (window.location.origin === SITE_ORIGIN) {
  startSiteBridge({ win: window, origin: SITE_ORIGIN, runtime: bx.runtime as unknown as SiteBridgeDeps["runtime"] });
}
