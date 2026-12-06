// Registers the Google results script on every Google country domain while the all-sites grant is held, and removes it when
// the grant goes. The manifest's static entry covers google.com; Firefox's static entry covers every https page.
import { createBrowserLogger, bx, hasSiteAccess } from "../platform";
import { readScriptingApi, type RegisteredContentScript, type ScriptingApi } from "../capture/tabFetch";

const MODULE = "searchScripts";
const SCRIPT_ID = "labshelf-search-results";

// Google's country domains after "google.", from www.google.com/supported_domains (checked 2026-12-06), without "com": the
// static manifest entry covers google.com, and registering it again would inject the script twice.
const GOOGLE_COUNTRY_DOMAINS = [
  "ad", "ae", "com.af", "com.ag", "al", "am", "co.ao", "com.ar", "as", "at", "com.au", "az", "ba", "com.bd", "be", "bf", "bg",
  "com.bh", "bi", "bj", "com.bn", "com.bo", "com.br", "bs", "bt", "co.bw", "by", "com.bz", "ca", "cat", "cd", "cf", "cg", "ch",
  "ci", "co.ck", "cl", "cm", "cn", "com.co", "co.cr", "com.cu", "cv", "com.cy", "cz", "de", "dj", "dk", "dm", "com.do", "dz",
  "com.ec", "ee", "com.eg", "es", "com.et", "fi", "com.fj", "fm", "fr", "ga", "ge", "gg", "com.gh", "com.gi", "gl", "gm", "gr",
  "com.gt", "gy", "com.hk", "hn", "hr", "ht", "hu", "co.id", "ie", "co.il", "im", "co.in", "iq", "is", "it", "je", "com.jm",
  "jo", "co.jp", "co.ke", "com.kh", "ki", "kg", "co.kr", "com.kw", "kz", "la", "com.lb", "li", "lk", "co.ls", "lt", "lu", "lv",
  "com.ly", "co.ma", "md", "me", "mg", "mk", "ml", "com.mm", "mn", "com.mt", "mu", "mv", "mw", "com.mx", "com.my", "co.mz",
  "com.na", "com.ng", "com.ni", "ne", "nl", "no", "com.np", "nr", "nu", "co.nz", "com.om", "com.pa", "com.pe", "com.pg",
  "com.ph", "com.pk", "pl", "pn", "com.pr", "ps", "pt", "com.py", "com.qa", "ro", "ru", "rw", "com.sa", "com.sb", "sc", "se",
  "com.sg", "sh", "si", "sk", "com.sl", "sn", "so", "sm", "sr", "st", "com.sv", "td", "tg", "co.th", "com.tj", "tl", "tm", "tn",
  "to", "com.tr", "tt", "com.tw", "co.tz", "com.ua", "co.ug", "co.uk", "com.uy", "co.uz", "com.vc", "co.ve", "co.vi",
  "com.vn", "vu", "ws", "rs", "co.za", "co.zm", "co.zw",
] as const;

/** @returns the Scholar and Search result patterns of every Google country domain but google.com */
export function googleResultsMatches(): string[] {
  return GOOGLE_COUNTRY_DOMAINS.flatMap((tld) => [`https://scholar.google.${tld}/scholar*`, `https://www.google.${tld}/search*`]);
}

function resultsScript(): RegisteredContentScript {
  return {
    id: SCRIPT_ID,
    matches: googleResultsMatches(),
    js: ["content/searchResults.js"],
    runAt: "document_idle",
    persistAcrossSessions: true,
  };
}

type RegisteringScriptingApi = ScriptingApi & Required<Omit<ScriptingApi, "executeScript">>;

// The four registration calls arrived together (Chrome 96, Firefox 102), so one stands for all.
function canRegister(scripting: ScriptingApi | undefined): scripting is RegisteringScriptingApi {
  return typeof scripting?.registerContentScripts === "function";
}

// PLATFORM: Firefox's manifest injects the script on every https page, so a registration there would inject it twice.
function staticScriptCoversAllSites(): boolean {
  return (bx.runtime.getManifest().content_scripts ?? []).some((script) => script.matches?.includes("https://*/*") === true);
}

async function syncOnce(): Promise<void> {
  const scripting = readScriptingApi();
  if (!canRegister(scripting)) return;
  try {
    if (staticScriptCoversAllSites()) return;
    const granted = await hasSiteAccess();
    const registered = (await scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] })).length > 0;
    if (granted && !registered) await scripting.registerContentScripts([resultsScript()]);
    else if (granted) await scripting.updateContentScripts([resultsScript()]);
    else if (registered) await scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
  } catch (error) {
    void createBrowserLogger().error(MODULE, error, { op: "syncSearchScripts" });
  }
}

let pending: Promise<void> = Promise.resolve();

/**
 * Brings the Google results registration in line with the all-sites grant: registered while it is held, gone without it.
 * Logs a failure and never throws. Calls run one after another, so the start-up and install calls cannot both register.
 */
export async function syncSearchScripts(): Promise<void> {
  const run = pending.then(syncOnce);
  pending = run;
  return run;
}
