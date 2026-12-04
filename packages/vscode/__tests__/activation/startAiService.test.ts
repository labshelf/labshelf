// startAiService skips AI when it is disabled in settings, passes the embedder on, and feeds paper events to the indexer through the subscription it hands the core factory.
import * as vscode from "vscode";
import { createAiService } from "@labshelf/core";
import { createLibraryEvents } from "../../src/library/index.js";
import { startAiService } from "../../src/activation/startAiService.js";
import type { ActiveServices } from "../../src/command/index.js";
import type { HostAdapters } from "../../src/activation/hostAdapters.js";

jest.mock("@labshelf/core", () => ({ ...jest.requireActual("@labshelf/core"), createAiService: jest.fn() }));

function setup() {
  const services = {
    logger: { log: jest.fn(), error: jest.fn() },
    paperService: { listPapers: jest.fn(), resolvePdfPath: jest.fn() },
    fileSystem: {},
    aiDatabasePath: "/db",
  } as unknown as ActiveServices;
  const adapters = { openAiStorage: jest.fn(async () => ({})), pdfOpener: {} } as unknown as HostAdapters;
  return { services, adapters, events: createLibraryEvents() };
}

describe("startAiService", () => {
  it("returns null without opening storage when AI is disabled in settings", async () => {
    const { services, adapters, events } = setup();
    jest.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({ get: () => false } as never);

    expect(await startAiService(events, services, adapters)).toBeNull();
    expect(adapters.openAiStorage).not.toHaveBeenCalled();
    expect(createAiService).not.toHaveBeenCalled();
  });

  it("maps added, updated and deleted events to upsert and remove ids, and stops after the disposer runs", async () => {
    const { services, adapters, events } = setup();
    jest.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({ get: () => true } as never);
    const started = { service: { tag: "service" }, dispose: jest.fn() };
    (createAiService as jest.Mock).mockReturnValue(started);
    const embedder = { modelId: "m", dimensions: 3, embed: jest.fn() };

    expect(await startAiService(events, services, adapters, embedder)).toBe(started);

    const { subscribe, embedder: passed } = (createAiService as jest.Mock).mock.calls[0][0];
    expect(passed).toBe(embedder);
    const onUpsert = jest.fn();
    const onRemove = jest.fn();
    const dispose = subscribe(onUpsert, onRemove);
    events.paperAdded.fire({ id: "a" } as never);
    events.paperUpdated.fire({ id: "b" } as never);
    events.paperDeleted.fire({ id: "c" });
    expect(onUpsert.mock.calls).toEqual([["a"], ["b"]]);
    expect(onRemove.mock.calls).toEqual([["c"]]);

    dispose();
    events.paperAdded.fire({ id: "d" } as never);
    expect(onUpsert).toHaveBeenCalledTimes(2);
  });
});
