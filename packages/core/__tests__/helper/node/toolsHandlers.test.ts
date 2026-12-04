// Tests the Tools tunnel of LabShelf Helper: the toolsRequest and toolsReply readers, the helper side that serves a ToolsPort through them,
// the client side that sends and receives tools.* messages, and the Helper's caches, which never include what it needs to start.
import * as path from "node:path";

import { parseHelperMessage } from "../../../src/helper/parseHelperMessage.js";
import { helperCanManageTools } from "../../../src/helper/helperPaths.js";
import { HelperConnection } from "../../../src/helper/helperClientConnection.js";
import { MAX_TOOLS_MESSAGE_BYTES, PROTOCOL_VERSION, TOOLS_CAPABILITY, type ToHelperMessage, type ToPageMessage } from "../../../src/helper/helperMessages.js";
import { HELPER_CAPABILITIES } from "../../../src/helper/node/helperHandlers.js";
import { createToolsHandlers, helperCacheLocations } from "../../../src/helper/node/toolsHandlers.js";
import type { ToolsPort, ToolsState } from "../../../src/tools/toolsModel.js";
import type { ILogger } from "../../../src/ports/index.js";

const STATE: ToolsState = { tools: [], caches: [], toolsDir: "/tools", activity: {} };

function fakeLogger(): ILogger & { errors: unknown[] } {
  const errors: unknown[] = [];
  return { errors, log: async () => undefined, error: async (_module, error) => { errors.push(error); } };
}

function fakePort(overrides: Partial<ToolsPort> = {}): ToolsPort & { calls: unknown[][] } {
  const calls: unknown[][] = [];
  return {
    calls,
    watch: (listener) => { calls.push(["watch"]); listener(STATE); return () => undefined; },
    refresh: async () => { calls.push(["refresh"]); },
    setPreference: async (id, preference) => { calls.push(["setPreference", id, preference]); },
    run: async (id, action) => { calls.push(["run", id, action]); },
    clearCache: async (id) => { calls.push(["clearCache", id]); },
    ...overrides,
  };
}

const request = (id: string, message: Record<string, unknown>): ToHelperMessage => {
  const parsed = parseHelperMessage({ v: PROTOCOL_VERSION, id, type: "toolsRequest", message }, "toHelper");
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.message;
};

describe("toolsRequest and toolsReply readers", () => {
  it("carry any tools.* message as is, so a new one needs no protocol change", () => {
    const parsed = parseHelperMessage({ v: PROTOCOL_VERSION, id: "1", type: "toolsRequest", message: { type: "tools.libraryInstall", id: "python", name: "numpy" } }, "toHelper");
    expect(parsed).toEqual({ ok: true, message: { v: PROTOCOL_VERSION, id: "1", type: "toolsRequest", message: { type: "tools.libraryInstall", id: "python", name: "numpy" } } });
    const reply = parseHelperMessage({ v: PROTOCOL_VERSION, id: "1", type: "toolsReply", message: { type: "tools.state", state: STATE } }, "toPage");
    expect(reply.ok && reply.message.type === "toolsReply" && reply.message.message).toEqual({ type: "tools.state", state: STATE });
  });

  it("refuse a message that is not a tools.* object or is too large", () => {
    const parse = (message: unknown) => parseHelperMessage({ v: PROTOCOL_VERSION, id: "1", type: "toolsRequest", message }, "toHelper");
    expect(parse("tools.ready")).toMatchObject({ ok: false, code: "invalid-field" });
    expect(parse({ type: "openProject" })).toMatchObject({ ok: false, code: "invalid-field" });
    expect(parse({ type: "tools.run", padding: "x".repeat(MAX_TOOLS_MESSAGE_BYTES) })).toMatchObject({ ok: false, code: "limit" });
  });
});

describe("createToolsHandlers", () => {
  it("serves the port: ready starts the watch, the state goes back as toolsReply under the latest id, and each call reaches the port", async () => {
    const port = fakePort();
    const sent: ToPageMessage[] = [];
    const { toolsRequest, dispose } = createToolsHandlers(port, fakeLogger());
    await toolsRequest(request("r1", { type: "tools.ready" }), (message) => sent.push(message));
    expect(sent).toEqual([{ v: PROTOCOL_VERSION, id: "r1", type: "toolsReply", message: { type: "tools.state", state: STATE } }]);
    await toolsRequest(request("r2", { type: "tools.run", id: "pandoc", action: "install" }), (message) => sent.push(message));
    await toolsRequest(request("r3", { type: "tools.clearCache", id: "all" }), (message) => sent.push(message));
    expect(port.calls).toEqual([["watch"], ["run", "pandoc", "install"], ["clearCache", "all"]]);
    dispose();
  });

  it("logs a port call that rejects instead of letting it escape", async () => {
    const logger = fakeLogger();
    const port = fakePort({ run: () => Promise.reject(new Error("No tool named nope")) });
    const { toolsRequest } = createToolsHandlers(port, logger);
    await toolsRequest(request("r1", { type: "tools.run", id: "nope", action: "install" }), () => undefined);
    await new Promise((resolve) => setImmediate(resolve));
    expect(logger.errors).toEqual([new Error("No tool named nope")]);
  });
});

describe("the helper announces and the page checks the tools capability", () => {
  it("lists tools among the capabilities and reads it back", () => {
    expect(HELPER_CAPABILITIES).toContain(TOOLS_CAPABILITY);
    expect(helperCanManageTools({ state: "ready", helperVersion: "1", host: "helper", tex: { source: "none", complete: false }, capabilities: [TOOLS_CAPABILITY] })).toBe(true);
    expect(helperCanManageTools({ state: "ready", helperVersion: "1", host: "helper", tex: { source: "none", complete: false }, capabilities: ["ocr"] })).toBe(false);
    expect(helperCanManageTools({ state: "not-installed" })).toBe(false);
  });
});

describe("the page's connection", () => {
  it("hands a toolsReply no request waits for to onUnmatched", () => {
    let deliver: (message: unknown, payload: Uint8Array) => void = () => undefined;
    const received: ToPageMessage[] = [];
    new HelperConnection({ post: () => undefined, onMessage: (listener) => { deliver = listener; }, onClose: () => undefined, close: () => undefined },
      fakeLogger(), { onUnmatched: (message) => received.push(message) });
    deliver({ v: PROTOCOL_VERSION, id: "r1", type: "toolsReply", message: { type: "tools.state", state: STATE } }, new Uint8Array());
    expect(received).toEqual([{ v: PROTOCOL_VERSION, id: "r1", type: "toolsReply", message: { type: "tools.state", state: STATE } }]);
  });
});

describe("helperCacheLocations", () => {
  it("lists only caches of the data folder, never bin, logs, cell drivers or pix2tex", () => {
    const folders = helperCacheLocations("/data").map((cache) => path.relative("/data", cache.path).split(path.sep)[0]);
    expect(folders).toEqual(["projects", "typst-fonts", "typst-packages", "biber-wasm", "publishing"]);
  });
});
