/**
 * The browser's Tools cards: the ToolsPort over the Helper's tools tunnel, the "Install LabShelf Helper to manage tools" notice when no Helper
 * serves them, the cards when one does, and the Helper card's connection line.
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
import type { HostToTools, ILogger, ToolsState, ToolsToHost } from "@labshelf/core";
import type { HelperState } from "@labshelf/core/helper";
import { createHelperToolsPort, describeHelperConnection, describeToolsUnavailable, helperToolsPanel, type ToolsHelper } from "../../src/options/toolsPanels";

const STATE: ToolsState = { tools: [], caches: [], toolsDir: "/tools", activity: {} };
const READY: HelperState = { state: "ready", helperVersion: "0.8.0", host: "helper", tex: { source: "none", complete: false }, capabilities: ["tools"] };
const logger: ILogger = { log: async () => undefined, error: async () => undefined };

function fakeHelper(state: HelperState | Error): ToolsHelper & { sent: ToolsToHost[]; push(message: HostToTools): void } {
  const listeners = new Set<(message: HostToTools) => void>();
  const sent: ToolsToHost[] = [];
  return {
    sent,
    connect: () => (state instanceof Error ? Promise.reject(state) : Promise.resolve(state)),
    postTools: async (message) => { sent.push(message); },
    onTools: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    push: (message) => { for (const listener of listeners) listener(message); },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createHelperToolsPort", () => {
  it("sends tools.* messages through the tunnel and reads the state the Helper pushes", async () => {
    const helper = fakeHelper(READY);
    const port = createHelperToolsPort(helper, logger);
    const states: ToolsState[] = [];
    port.watch((state) => states.push(state));
    await port.run("pandoc", "install");
    await port.clearCache("all");
    helper.push({ type: "tools.state", state: STATE });
    expect(helper.sent).toEqual([{ type: "tools.ready" }, { type: "tools.run", id: "pandoc", action: "install" }, { type: "tools.clearCache", id: "all" }]);
    expect(states).toEqual([STATE]);
  });
});

describe("describeToolsUnavailable", () => {
  it("asks to install the Helper when none answers, to update an old one, and nothing when it serves tools", () => {
    expect(describeToolsUnavailable(undefined)).toBe("Install LabShelf Helper to manage tools");
    expect(describeToolsUnavailable({ state: "not-installed" })).toBe("Install LabShelf Helper to manage tools");
    expect(describeToolsUnavailable({ ...READY, capabilities: ["ocr"] })).toBe("Update LabShelf Helper to manage tools from the browser.");
    expect(describeToolsUnavailable(READY)).toBeUndefined();
  });
});

describe("helperToolsPanel", () => {
  it("shows the notice with the way to the Helper's setup card when no Helper is reachable", async () => {
    const container = document.createElement("div");
    const mount = jest.fn();
    helperToolsPanel("Programs LabShelf runs", () => fakeHelper(new Error("no host")), () => createHelperToolsPort(fakeHelper(READY), logger), logger, mount)(container);
    await settle();
    expect(container.textContent).toContain("Install LabShelf Helper to manage tools");
    expect(container.querySelector("[data-helper-setup]")?.getAttribute("href")).toBe("#tools");
    expect(mount).not.toHaveBeenCalled();
  });

  it("mounts the card over the tools port when the Helper serves tools", async () => {
    const container = document.createElement("div");
    const mount = jest.fn();
    helperToolsPanel("Programs LabShelf runs", () => fakeHelper(READY), () => createHelperToolsPort(fakeHelper(READY), logger), logger, mount)(container);
    await settle();
    expect(mount).toHaveBeenCalledWith(container, expect.objectContaining({ watch: expect.any(Function) }));
    expect(container.textContent).not.toContain("Install LabShelf Helper");
  });
});

describe("describeHelperConnection", () => {
  it("names the version and the program that answers, or that nothing is connected", () => {
    expect(describeHelperConnection(READY)).toBe("Connected · version 0.8.0 · standalone");
    expect(describeHelperConnection({ ...READY, host: "vscode", capabilities: [] })).toBe("Connected · version 0.8.0 · through the VS Code extension · cannot manage tools yet");
    expect(describeHelperConnection(undefined)).toContain("Not connected");
  });
});
