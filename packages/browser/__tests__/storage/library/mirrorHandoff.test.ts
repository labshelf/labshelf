/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Pins how the app opens the Mirror /open/ handed over: the token waits in sessionStorage under one key, is read once and removed even
// when opening fails, the query leaves the address, and the Mirror becomes the library location like the gate's own Mirror button.
import type { ILogger } from "@labshelf/core";

const openRemoteLibrary = jest.fn();
const createMirrorFileSystem = jest.fn();
const openMirrorLibrary = jest.fn();

jest.mock("../../../src/remoteLibrary/mirrorClient", () => ({ openRemoteLibrary: (...args: unknown[]) => openRemoteLibrary(...args) }));
jest.mock("../../../src/remoteLibrary/mirrorFileSystem", () => ({ createMirrorFileSystem: (...args: unknown[]) => createMirrorFileSystem(...args) }));
jest.mock("../../../src/storage/libraryFileSystem", () => ({ openMirrorLibrary: (...args: unknown[]) => openMirrorLibrary(...args) }));

import { MIRROR_HANDOFF_TOKEN_KEY, openHandedOverMirror } from "../../../src/storage/library/banner";

const logger: ILogger = { log: async () => undefined, error: async () => undefined } as unknown as ILogger;

class MemoryStorage {
  readonly values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
  removeItem(key: string): void { this.values.delete(key); }
}

function env(href: string, storage = new MemoryStorage()) {
  const replaceState = jest.fn();
  return { storage, replaceState, env: { location: { href }, storage, history: { state: null, replaceState } } };
}

const fakeFs = { flush: jest.fn(async () => undefined) };
const client = { index: jest.fn(async () => ({})) };

beforeEach(() => {
  jest.clearAllMocks();
  client.index.mockResolvedValue({});
  openRemoteLibrary.mockResolvedValue({ kind: "ready", client, workerUrl: "https://relay.example" });
  createMirrorFileSystem.mockResolvedValue(fakeFs);
  openMirrorLibrary.mockResolvedValue({ kind: "mirror" });
});

describe("openHandedOverMirror", () => {
  it("9.4a opens the Mirror with the stored token, removes the token and drops the query", async () => {
    const { storage, replaceState, env: e } = env("https://labshelf.org/app/?source=mirror&paper=p1#/papers");
    storage.setItem(MIRROR_HANDOFF_TOKEN_KEY, "tok-1");
    const result = await openHandedOverMirror(logger, e);
    expect(result).toEqual({ kind: "opened", location: { kind: "mirror" } });
    expect(openRemoteLibrary).toHaveBeenCalledWith("tok-1", expect.objectContaining({ fetch: expect.any(Function) }));
    expect(createMirrorFileSystem).toHaveBeenCalledWith({}, client);
    expect(openMirrorLibrary).toHaveBeenCalledWith({ workerUrl: "https://relay.example", fs: fakeFs });
    expect(storage.getItem(MIRROR_HANDOFF_TOKEN_KEY)).toBeNull();
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState).toHaveBeenCalledWith(null, "", "/app/?paper=p1#/papers");
  });

  it("9.4a without a token it opens nothing (the gate shows) and still drops the query", async () => {
    const { replaceState, env: e } = env("https://labshelf.org/app/?source=mirror");
    expect(await openHandedOverMirror(logger, e)).toEqual({ kind: "none" });
    expect(openRemoteLibrary).not.toHaveBeenCalled();
    expect(openMirrorLibrary).not.toHaveBeenCalled();
    expect(replaceState).toHaveBeenCalledWith(null, "", "/app/");
  });

  it("9.4a leaves a visit without source=mirror alone, including a token that is not for it", async () => {
    const { storage, replaceState, env: e } = env("https://labshelf.org/app/?paper=p1");
    storage.setItem(MIRROR_HANDOFF_TOKEN_KEY, "tok-1");
    expect(await openHandedOverMirror(logger, e)).toEqual({ kind: "none" });
    expect(openRemoteLibrary).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
    expect(storage.getItem(MIRROR_HANDOFF_TOKEN_KEY)).toBe("tok-1");
  });

  it("9.4a removes the token and reports the error text when the Mirror is not ready", async () => {
    const { storage, replaceState, env: e } = env("https://labshelf.org/app/?source=mirror");
    storage.setItem(MIRROR_HANDOFF_TOKEN_KEY, "tok-1");
    openRemoteLibrary.mockResolvedValue({ kind: "off" });
    const result = await openHandedOverMirror(logger, e);
    expect(result.kind).toBe("failed");
    expect(result.kind === "failed" && result.message).toMatch(/Remote access is off/);
    expect(storage.getItem(MIRROR_HANDOFF_TOKEN_KEY)).toBeNull();
    expect(openMirrorLibrary).not.toHaveBeenCalled();
    expect(replaceState).toHaveBeenCalledWith(null, "", "/app/");
  });

  it("9.4a removes the token and reports the message when opening throws", async () => {
    const { storage, env: e } = env("https://labshelf.org/app/?source=mirror");
    storage.setItem(MIRROR_HANDOFF_TOKEN_KEY, "tok-1");
    openRemoteLibrary.mockRejectedValue(new Error("network down"));
    expect(await openHandedOverMirror(logger, e)).toEqual({ kind: "failed", message: "network down" });
    expect(storage.getItem(MIRROR_HANDOFF_TOKEN_KEY)).toBeNull();
  });

  it("9.4a never writes the token anywhere else", async () => {
    const { storage, env: e } = env("https://labshelf.org/app/?source=mirror");
    storage.setItem(MIRROR_HANDOFF_TOKEN_KEY, "tok-1");
    const setItem = jest.spyOn(storage, "setItem");
    await openHandedOverMirror(logger, e);
    expect(setItem).not.toHaveBeenCalled();
  });
});
