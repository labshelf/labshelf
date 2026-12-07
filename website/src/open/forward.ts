// The /open/ alias of the app: a popup sign-in return is handed back, a Mirror code is exchanged, then the page forwards to /app/.
import { finishSignIn, handBackPopupSignIn } from "./signIn.js";

/** Where the app lives; /open/ without parameters forwards here. */
export const APP_URL = "/app/";
/** The app with the Cloudflare Mirror selected as its library source. */
export const APP_MIRROR_URL = "/app/?source=mirror";
/** The sessionStorage key (same origin, same tab) the Mirror's access token waits under for the app; the app reads it once and removes it. */
export const MIRROR_TOKEN_KEY = "labshelf.open.mirrorToken";

/** `popup`: handed back and closed; `mirror`: exchanged and forwarded with the Mirror source; `app`: forwarded as is. */
export type OpenOutcome = "popup" | "mirror" | "app";

/**
 * Handles an /open/ visit: a popup sign-in return is posted back and the popup closed (no forward); a Mirror code is exchanged here and
 * the token left in sessionStorage for /app/ (never in the URL); then the page moves to /app/ with location.replace, so Back does not
 * repeat the exchange. Rejects, without forwarding, when the return cannot be finished.
 */
export async function forwardOpen(env: {
  location: Location;
  storage: Storage;
  fetch: typeof fetch;
  close(): void;
  channel?: NonNullable<Parameters<typeof handBackPopupSignIn>[0]["channel"]>;
}): Promise<OpenOutcome> {
  if (handBackPopupSignIn({ location: env.location, close: env.close, ...(env.channel ? { channel: env.channel } : {}) })) { return "popup"; }
  const token = await finishSignIn({ storage: env.storage, location: env.location, fetch: env.fetch });
  if (token === undefined) {
    env.location.replace(APP_URL);
    return "app";
  }
  env.storage.setItem(MIRROR_TOKEN_KEY, token);
  env.location.replace(APP_MIRROR_URL);
  return "mirror";
}
