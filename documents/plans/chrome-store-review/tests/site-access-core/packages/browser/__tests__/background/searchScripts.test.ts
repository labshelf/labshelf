/**
 * Spec site-access-core, A5: the background registers the Google results script on every Google country domain once the
 * all-sites grant is held, removes it when the grant goes, leaves Firefox's static all-https script alone and never throws.
 */
const mockPermissions = {
  contains: jest.fn(),
  request: jest.fn(),
  onAdded: { addListener: jest.fn(), removeListener: jest.fn() },
  onRemoved: { addListener: jest.fn(), removeListener: jest.fn() },
};
let mockManifest: Record<string, unknown> = {};
jest.mock("webextension-polyfill", () => ({
  permissions: mockPermissions,
  runtime: { getManifest: () => mockManifest },
  storage: { local: { get: async () => ({}), set: async () => undefined } },
}));

import { googleResultsMatches, syncSearchScripts } from "../../src/background/searchScripts";

const ID = "labshelf-search-results";
const chromeManifest = {
  host_permissions: ["https://api.crossref.org/*"],
  content_scripts: [{
    matches: ["https://scholar.google.com/scholar*", "https://www.google.com/search*"],
    js: ["content/searchResults.js"],
    run_at: "document_idle",
  }],
};
const firefoxManifest = {
  host_permissions: ["https://*/*"],
  content_scripts: [{ matches: ["https://*/*"], js: ["content/searchResults.js"], run_at: "document_idle" }],
};

function fakeScripting(registered: Array<{ id: string }> = []) {
  return {
    registerContentScripts: jest.fn(async () => undefined),
    updateContentScripts: jest.fn(async () => undefined),
    unregisterContentScripts: jest.fn(async () => undefined),
    getRegisteredContentScripts: jest.fn(async () => registered),
  };
}
type Scripting = ReturnType<typeof fakeScripting>;

const globals = globalThis as unknown as { chrome?: unknown; browser?: unknown };
function install(scripting: Partial<Scripting> | undefined) {
  globals.chrome = scripting ? { scripting } : {};
}

beforeEach(() => {
  jest.clearAllMocks();
  mockManifest = chromeManifest;
  mockPermissions.contains.mockResolvedValue(true);
});
afterEach(() => {
  delete globals.chrome;
  delete globals.browser;
});

describe("googleResultsMatches", () => {
  it("A5 has the scholar and search patterns of a country domain", () => {
    const matches = googleResultsMatches();
    expect(matches).toEqual(expect.arrayContaining([
      "https://scholar.google.com.br/scholar*",
      "https://www.google.com.br/search*",
      "https://scholar.google.co.uk/scholar*",
      "https://www.google.co.uk/search*",
    ]));
  });

  it("A5 covers the listed country domains", () => {
    const matches = googleResultsMatches();
    for (const tld of ["com.br", "co.uk", "de", "fr", "es", "it", "ca", "com.au", "co.jp", "co.in", "nl", "pt", "com.mx", "ch", "at", "be", "pl", "se"]) {
      expect(matches).toContain(`https://scholar.google.${tld}/scholar*`);
      expect(matches).toContain(`https://www.google.${tld}/search*`);
    }
  });

  it("A5 leaves out the .com patterns, which the static manifest entry covers", () => {
    const matches = googleResultsMatches();
    expect(matches).not.toContain("https://scholar.google.com/scholar*");
    expect(matches).not.toContain("https://www.google.com/search*");
  });

  it("A5 has no duplicate and only the two pattern shapes", () => {
    const matches = googleResultsMatches();
    expect(new Set(matches).size).toBe(matches.length);
    for (const match of matches) {
      expect(match).toMatch(/^https:\/\/(scholar\.google\.[a-z.]+\/scholar\*|www\.google\.[a-z.]+\/search\*)$/);
    }
  });
});

describe("syncSearchScripts", () => {
  it("A5 registers the script once when granted and nothing is registered", async () => {
    const scripting = fakeScripting([]);
    install(scripting);
    await syncSearchScripts();
    expect(scripting.getRegisteredContentScripts).toHaveBeenCalledWith({ ids: [ID] });
    expect(scripting.registerContentScripts).toHaveBeenCalledTimes(1);
    const [scripts] = scripting.registerContentScripts.mock.calls[0] as unknown as [Array<Record<string, unknown>>];
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toMatchObject({ id: ID, js: ["content/searchResults.js"], runAt: "document_idle", persistAcrossSessions: true });
    expect(scripts[0].matches).toEqual(googleResultsMatches());
    expect(scripting.updateContentScripts).not.toHaveBeenCalled();
    expect(scripting.unregisterContentScripts).not.toHaveBeenCalled();
  });

  it("A5 registers matches that include the .com.br and .co.uk patterns and no .com pattern", async () => {
    const scripting = fakeScripting([]);
    install(scripting);
    await syncSearchScripts();
    const [scripts] = scripting.registerContentScripts.mock.calls[0] as unknown as [Array<{ matches: string[] }>];
    expect(scripts[0].matches).toEqual(expect.arrayContaining(["https://scholar.google.com.br/scholar*", "https://www.google.co.uk/search*"]));
    expect(scripts[0].matches).not.toContain("https://scholar.google.com/scholar*");
    expect(scripts[0].matches).not.toContain("https://www.google.com/search*");
  });

  it("A5 updates the registration with the current matches when granted and already registered", async () => {
    const scripting = fakeScripting([{ id: ID }]);
    install(scripting);
    await syncSearchScripts();
    expect(scripting.updateContentScripts).toHaveBeenCalledTimes(1);
    const [scripts] = scripting.updateContentScripts.mock.calls[0] as unknown as [Array<Record<string, unknown>>];
    expect(scripts[0]).toMatchObject({ id: ID });
    expect(scripts[0].matches).toEqual(googleResultsMatches());
    expect(scripting.registerContentScripts).not.toHaveBeenCalled();
    expect(scripting.unregisterContentScripts).not.toHaveBeenCalled();
  });

  it("A5 unregisters the script when not granted and registered", async () => {
    mockPermissions.contains.mockResolvedValue(false);
    const scripting = fakeScripting([{ id: ID }]);
    install(scripting);
    await syncSearchScripts();
    expect(scripting.unregisterContentScripts).toHaveBeenCalledTimes(1);
    expect(scripting.unregisterContentScripts).toHaveBeenCalledWith({ ids: [ID] });
    expect(scripting.registerContentScripts).not.toHaveBeenCalled();
    expect(scripting.updateContentScripts).not.toHaveBeenCalled();
  });

  it("A5 does nothing when not granted and nothing is registered", async () => {
    mockPermissions.contains.mockResolvedValue(false);
    const scripting = fakeScripting([]);
    install(scripting);
    await syncSearchScripts();
    expect(scripting.registerContentScripts).not.toHaveBeenCalled();
    expect(scripting.updateContentScripts).not.toHaveBeenCalled();
    expect(scripting.unregisterContentScripts).not.toHaveBeenCalled();
  });

  it("A5 makes no scripting call when a manifest content script matches https://*/*", async () => {
    mockManifest = firefoxManifest;
    const scripting = fakeScripting([]);
    install(scripting);
    await syncSearchScripts();
    expect(scripting.registerContentScripts).not.toHaveBeenCalled();
    expect(scripting.updateContentScripts).not.toHaveBeenCalled();
    expect(scripting.unregisterContentScripts).not.toHaveBeenCalled();
    expect(scripting.getRegisteredContentScripts).not.toHaveBeenCalled();
  });

  it("A5 does not throw when the scripting API is missing", async () => {
    install(undefined);
    await expect(syncSearchScripts()).resolves.toBeUndefined();
  });

  it("A5 does not throw when the scripting API has no registerContentScripts", async () => {
    install({ getRegisteredContentScripts: jest.fn(async () => []) });
    await expect(syncSearchScripts()).resolves.toBeUndefined();
  });

  it("A5 does not throw when the registration fails", async () => {
    const scripting = fakeScripting([]);
    scripting.registerContentScripts.mockRejectedValue(new Error("Duplicate script ID"));
    install(scripting);
    await expect(syncSearchScripts()).resolves.toBeUndefined();
  });

  it("A5 does not throw when the registered scripts cannot be read", async () => {
    const scripting = fakeScripting([]);
    scripting.getRegisteredContentScripts.mockRejectedValue(new Error("boom"));
    install(scripting);
    await expect(syncSearchScripts()).resolves.toBeUndefined();
  });
});
