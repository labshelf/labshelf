/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Pins how the Mirror button recovers from a relay whose workers.dev address is off: the site's repair endpoint turns it on, the open is
// retried until Cloudflare serves it, and a deleted relay or a read-only token gets its own message. The token goes nowhere but the repair call.
import type { ILogger } from "@labshelf/core";

const openRemoteLibrary = jest.fn();

jest.mock("../../../src/remoteLibrary/mirrorClient", () => ({ openRemoteLibrary: (...args: unknown[]) => openRemoteLibrary(...args) }));

import { openMirrorRepairing } from "../../../src/storage/library/banner";

const TOKEN = "cf-secret-token";
const UNREACHABLE = { kind: "unreachable", relayUrl: "https://ls-a.lab.workers.dev" };
const READY = { kind: "ready", client: {}, workerUrl: "https://ls-a.lab.workers.dev" };

const log = jest.fn(async () => undefined);
const logger = { log, error: async () => undefined } as unknown as ILogger;
const sleep = jest.fn(async () => undefined);

// jsdom has no Response, so the answer is the slice of one the page reads.
const answering = (body: unknown, status = 200) =>
  jest.fn(async () => ({ ok: status < 400, status, json: async () => body })) as unknown as typeof fetch & jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
});

describe("openMirrorRepairing", () => {
  it("opens without calling the repair endpoint when the relay answers", async () => {
    openRemoteLibrary.mockResolvedValue(READY);
    const doFetch = answering({ state: "reEnabled" });
    expect(await openMirrorRepairing(TOKEN, logger, { fetch: doFetch, sleep })).toBe(READY);
    expect(doFetch).not.toHaveBeenCalled();
  });

  it("turns the address back on, retries after the wait and then opens", async () => {
    openRemoteLibrary.mockResolvedValueOnce(UNREACHABLE).mockResolvedValueOnce(UNREACHABLE).mockResolvedValueOnce(READY);
    const doFetch = answering({ state: "reEnabled" });
    expect(await openMirrorRepairing(TOKEN, logger, { fetch: doFetch, sleep })).toBe(READY);
    expect(doFetch).toHaveBeenCalledWith("https://labshelf.org/api/relay/repair", { method: "POST", headers: { authorization: `Bearer ${TOKEN}` } });
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(3000);
    expect(log).toHaveBeenCalledWith("INFO", "library.libraryLocation", "Turned the relay's address back on");
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
  });

  it("gives up after 90 seconds of waiting with the not-serving message", async () => {
    openRemoteLibrary.mockResolvedValue(UNREACHABLE);
    await expect(openMirrorRepairing(TOKEN, logger, { fetch: answering({ state: "reEnabled" }), sleep })).rejects.toThrow(/not serving it yet/);
    expect(sleep).toHaveBeenCalledTimes(30);
  });

  it("says the relay is gone when the Worker is missing", async () => {
    openRemoteLibrary.mockResolvedValue(UNREACHABLE);
    await expect(openMirrorRepairing(TOKEN, logger, { fetch: answering({ state: "missing" }), sleep })).rejects.toThrow(/no longer in your Cloudflare account/);
    expect(sleep).not.toHaveBeenCalled();
  });

  it.each([["forbidden"], ["enabled"], ["notOwned"]])("answers the try-again message for a %s repair", async (state) => {
    openRemoteLibrary.mockResolvedValue(UNREACHABLE);
    await expect(openMirrorRepairing(TOKEN, logger, { fetch: answering({ state }), sleep })).rejects.toThrow("Your LabShelf relay cannot be reached right now. Try again in a few minutes.");
  });

  it("answers the try-again message when the repair call fails", async () => {
    openRemoteLibrary.mockResolvedValue(UNREACHABLE);
    const down = jest.fn(async () => { throw new TypeError("offline"); }) as unknown as typeof fetch;
    await expect(openMirrorRepairing(TOKEN, logger, { fetch: down, sleep })).rejects.toThrow(/Try again in a few minutes/);
    await expect(openMirrorRepairing(TOKEN, logger, { fetch: answering({ error: "unavailable" }, 503), sleep })).rejects.toThrow(/Try again in a few minutes/);
  });
});
