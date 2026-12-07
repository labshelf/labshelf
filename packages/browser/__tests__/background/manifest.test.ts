// Spec 8.1 (website-app): the extension shrinks to capture. Its manifests ship no library, reader or options page,
// no native messaging, no web-accessible library page and no app-only host, and load the site bridge on the app.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

interface ContentScript { matches: string[]; js: string[] }
interface Manifest {
  permissions?: string[];
  host_permissions?: string[];
  content_scripts?: ContentScript[];
  web_accessible_resources?: Array<{ resources: string[] }>;
  options_ui?: unknown;
  options_page?: unknown;
  protocol_handlers?: unknown;
}

const read = (target: string): Manifest =>
  JSON.parse(readFileSync(resolve(__dirname, `../../manifest.${target}.json`), "utf8")) as Manifest;

describe.each(["chrome", "firefox"])("manifest.%s.json", (target) => {
  const manifest = read(target);

  it("8.1a has no options page", () => {
    expect(manifest.options_ui).toBeUndefined();
    expect(manifest.options_page).toBeUndefined();
  });

  it("8.1a asks for no native messaging", () => {
    expect(manifest.permissions ?? []).not.toContain("nativeMessaging");
  });

  it("8.1a exposes no library page to the web", () => {
    const resources = (manifest.web_accessible_resources ?? []).flatMap((w) => w.resources);
    expect(resources.filter((r) => r.startsWith("libraryPage/"))).toEqual([]);
  });

  it("8.1a loads a content script on https://labshelf.org/app/*", () => {
    const bridge = (manifest.content_scripts ?? []).find((c) => c.matches.includes("https://labshelf.org/app/*"));
    expect(bridge).toBeDefined();
    expect(bridge!.js).toEqual(["content/siteBridge.js"]);
  });

  it("8.1a keeps no app-only host (relay deploy, the site itself)", () => {
    const hosts = manifest.host_permissions ?? [];
    for (const appOnly of ["https://api.cloudflare.com/*", "https://dash.cloudflare.com/*", "https://labshelf.org/*"]) {
      expect(hosts).not.toContain(appOnly);
    }
  });

  it("8.1a registers no web+labshelf handler (the site does)", () => {
    expect(manifest.protocol_handlers).toBeUndefined();
  });
});

describe("manifest.chrome.json fetch hosts", () => {
  it("8.1c grants every exact no-CORS host the background fetches for the site", () => {
    const hosts = read("chrome").host_permissions ?? [];
    for (const host of ["export.arxiv.org", "dblp.org", "pmc.ncbi.nlm.nih.gov", "pmc-oa-opendata.s3.amazonaws.com"]) {
      expect(hosts).toContain(`https://${host}/*`);
    }
  });
});
