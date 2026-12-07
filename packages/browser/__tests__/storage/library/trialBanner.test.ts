/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Pins the site's location gate per browser (folder picker or the Helper steps, both with the trial) and the trial banner's copy, its
// Move action by environment and the limit it shows.
const mockLocation: { current: unknown } = { current: { kind: "none", reason: "not-chosen" } };
jest.mock("../../../src/platform/extensionPort", () => ({ ...jest.requireActual("../../../src/platform/extensionPort"), runsOnSite: () => true }));
jest.mock("../../../src/storage/libraryFileSystem", () => ({
  readLibraryLocation: async () => mockLocation.current,
  refreshStoredLibraryLocation: async () => mockLocation.current,
  refreshFromFiles: async () => undefined,
  attachPickedDir: async () => mockLocation.current,
  startTrialLibrary: async () => ({ kind: "trial" }),
  readFolderFileSystem: () => undefined,
  readLibraryLocations: () => ({ browserFileSystem: undefined }),
}));

import type { ILogger } from "@labshelf/core";
import { mountSourceBanner } from "../../../src/storage/library/banner";
import { renderTrialBanner } from "../../../src/storage/library/trialBanner";
import { TrialLimit } from "../../../src/storage/trialFileSystem";

const logger = { log: async () => undefined, error: async () => undefined } as unknown as ILogger;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const labels = (root: ParentNode): string[] => [...root.querySelectorAll("button, a")].map((el) => el.textContent?.trim() ?? "");

describe("location gate", () => {
  afterEach(() => { delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker; document.body.className = ""; });

  it("7.2a offers Choose a folder and Try without installing where folders can be picked", async () => {
    (window as { showDirectoryPicker?: unknown }).showDirectoryPicker = () => undefined;
    const host = document.createElement("div");
    mountSourceBanner(host, { logger, onFolder: () => undefined });
    await flush();
    expect(labels(host)).toEqual(expect.arrayContaining(["Choose a folder", "Try without installing"]));
    expect(labels(host)).not.toContain("Pair with the Helper");
    expect(document.body.classList.contains("lsrc-gated")).toBe(true);
  });

  it("7.2a shows the Helper steps and Try without installing where folders cannot be picked", async () => {
    const host = document.createElement("div");
    mountSourceBanner(host, { logger, onFolder: () => undefined });
    await flush();
    const found = labels(host);
    expect(found).toEqual(expect.arrayContaining(["Install the Helper", "Pair with the Helper", "Choose a folder", "Try without installing"]));
    expect(found.indexOf("Install the Helper")).toBeLessThan(found.indexOf("Pair with the Helper"));
    expect(found.indexOf("Pair with the Helper")).toBeLessThan(found.indexOf("Choose a folder"));
    expect(host.textContent).toMatch(/apps on this device/);
  });

  it("7.2a leaves the gate once the trial starts", async () => {
    (window as { showDirectoryPicker?: unknown }).showDirectoryPicker = () => undefined;
    const host = document.createElement("div");
    const onFolder = jest.fn();
    mountSourceBanner(host, { logger, onFolder });
    await flush();
    [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Try without installing"))!.click();
    await flush();
    expect(onFolder).toHaveBeenCalled();
    expect(host.childElementCount).toBe(0);
    expect(document.body.classList.contains("lsrc-gated")).toBe(false);
  });
});

describe("trial banner", () => {
  it("7.2b says the data lives in the browser and offers Move to a folder or Move to the Helper", () => {
    const folder = renderTrialBanner({ destination: "folder", onMove: () => undefined });
    expect(folder.root.textContent).toContain("Test mode — data lives in the browser and can disappear.");
    expect(labels(folder.root)).toContain("Move to a folder");
    const helper = renderTrialBanner({ destination: "helper", onMove: () => undefined });
    expect(labels(helper.root)).toContain("Move to the Helper");
  });

  it("7.2b runs the move from its action", () => {
    const onMove = jest.fn();
    const banner = renderTrialBanner({ destination: "folder", onMove });
    banner.root.querySelector("button")!.click();
    expect(onMove).toHaveBeenCalled();
  });

  it("shows a TrialLimit's limit beside the Move action", () => {
    const banner = renderTrialBanner({ destination: "helper", onMove: () => undefined });
    banner.showLimit(new TrialLimit("papers", 4));
    expect(banner.root.textContent).toMatch(/at most 4 papers/);
    expect(labels(banner.root)).toContain("Move to the Helper");
  });
});
