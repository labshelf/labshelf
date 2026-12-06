/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Tests the Publisher sites card of the browser's Settings: it shows whether LabShelf may read publisher sites, offers Allow from a click that
// asks the browser at once, follows the permission changes without a reload, and leaves no listener behind once disposed.
const ALL_SITES = ["https://*/*", "http://*/*"];
type Listener = (change: { origins?: string[] }) => void;
const added = new Set<Listener>();
const removed = new Set<Listener>();
const contains = jest.fn<Promise<boolean>, [unknown]>();
const request = jest.fn<Promise<boolean>, [unknown]>();
jest.mock("webextension-polyfill", () => ({
  permissions: {
    contains: (query: unknown) => contains(query),
    request: (query: unknown) => request(query),
    onAdded: { addListener: (l: Listener) => added.add(l), removeListener: (l: Listener) => added.delete(l) },
    onRemoved: { addListener: (l: Listener) => removed.add(l), removeListener: (l: Listener) => removed.delete(l) },
  },
  runtime: { getManifest: () => ({ host_permissions: [] }) },
}));

import { mountSiteAccessSection } from "../../src/options/siteAccessSection";

const NOT_GRANTED = "LabShelf looks for PDFs only in open APIs until you allow it to read publisher sites.";
const GRANTED = "LabShelf can read publisher sites to find PDFs and adds Save to Google results in every country.";

const flush = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)); };
const allowButton = (host: HTMLElement): HTMLButtonElement | undefined =>
  [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Allow");

/** Mounts the card over a browser that answers `granted` to the first read. */
async function mount(granted: boolean) {
  contains.mockResolvedValue(granted);
  const host = document.createElement("div");
  document.body.append(host);
  const dispose = mountSiteAccessSection(host);
  await flush();
  return { host, dispose };
}

beforeEach(() => {
  added.clear();
  removed.clear();
  contains.mockReset();
  request.mockReset();
  request.mockResolvedValue(true);
  document.body.replaceChildren();
});

describe("Publisher sites card", () => {
  it("set.a shows the not-granted text and an Allow button when site access is not granted", async () => {
    const { host } = await mount(false);
    expect(contains).toHaveBeenCalledWith({ origins: ALL_SITES });
    expect(host.textContent).toContain(NOT_GRANTED);
    expect(host.textContent).not.toContain(GRANTED);
    expect(allowButton(host)).toBeDefined();
  });

  it("set.a shows the granted text and no button when site access is already granted", async () => {
    const { host } = await mount(true);
    expect(host.textContent).toContain(GRANTED);
    expect(host.textContent).not.toContain(NOT_GRANTED);
    expect(host.querySelector("button")).toBeNull();
  });

  it("set.a switches to the granted text without Allow when the change listener fires true", async () => {
    const { host } = await mount(false);
    expect(added.size).toBeGreaterThan(0);
    contains.mockResolvedValue(true);
    for (const listener of [...added]) listener({ origins: ALL_SITES });
    await flush();
    expect(host.textContent).toContain(GRANTED);
    expect(host.textContent).not.toContain(NOT_GRANTED);
    expect(allowButton(host)).toBeUndefined();
  });

  it("set.a goes back to Allow when the grant is removed", async () => {
    const { host } = await mount(true);
    contains.mockResolvedValue(false);
    for (const listener of [...removed]) listener({ origins: ALL_SITES });
    await flush();
    expect(host.textContent).toContain(NOT_GRANTED);
    expect(allowButton(host)).toBeDefined();
  });

  it("set.a removes every listener it added when the disposer runs", async () => {
    const { dispose } = await mount(false);
    expect(added.size).toBeGreaterThan(0);
    expect(removed.size).toBeGreaterThan(0);
    dispose();
    expect(added.size).toBe(0);
    expect(removed.size).toBe(0);
  });

  it("A3 asks the browser for all sites synchronously inside the Allow click", async () => {
    const { host } = await mount(false);
    request.mockClear();
    allowButton(host)!.click();
    // No await between the click and this line: a gesture does not survive one.
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith({ origins: ALL_SITES });
    await flush();
  });

  it("A3 does not throw or change the card when the browser refuses the request", async () => {
    const { host } = await mount(false);
    request.mockResolvedValue(false);
    allowButton(host)!.click();
    await flush();
    expect(host.textContent).toContain(NOT_GRANTED);
    expect(allowButton(host)).toBeDefined();
  });
});
