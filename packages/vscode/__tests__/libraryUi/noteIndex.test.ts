// Tests the note link index: built on the first request, rebuilt when a note is saved, empty without a library.
import type { NoteSource } from "@labshelf/core";
import * as vscode from "vscode";
import { NoteLinkIndexer } from "../../src/libraryUi/noteIndex";
import { fakeLogger } from "../support/writingFixtures";

describe("NoteLinkIndexer", () => {
  function setup(source: () => NoteSource | undefined) {
    const logger = fakeLogger();
    const indexer = new NoteLinkIndexer({ source, folders: () => ["/lib"], changes: [], logger });
    return { indexer, logger };
  }

  const noteSource = (text: () => string): NoteSource => ({
    papers: async () => [],
    paperIdsWithNotes: async () => ["p2"],
    paperNotesText: async () => text(),
    projects: async () => [],
    projectNotes: async () => [],
    readProjectFile: async () => "",
    spaces: () => [],
    spaceNotes: { list: async () => [], read: async () => [] },
    warn: jest.fn(),
  });

  it("indexes the notes that link to a cite key", async () => {
    const { indexer } = setup(() => noteSource(() => "See [Smith](labshelf:smith2020)."));
    const index = await indexer.index();
    expect(index.get("smith2020")).toEqual([expect.objectContaining({ ref: { kind: "paper", id: "p2" }, links: 1 })]);
    indexer.dispose();
  });

  it("is empty while no library is open", async () => {
    const { indexer } = setup(() => undefined);
    expect((await indexer.index()).size).toBe(0);
    indexer.dispose();
  });

  it("watches the folders' notes and fires when a rebuild finishes", async () => {
    jest.useFakeTimers();
    try {
      let text = "none";
      const { indexer } = setup(() => noteSource(() => text));
      await indexer.index();
      expect(vscode.workspace.createFileSystemWatcher).toHaveBeenCalled();
      const changed = jest.fn();
      indexer.onDidChange(changed);
      text = "[Smith](labshelf:smith2020)";
      (vscode.workspace.onDidSaveTextDocument as jest.Mock).mock.calls.at(-1)![0]({ uri: { scheme: "file", fsPath: "/lib/p2/notes.qmd" } });
      await jest.advanceTimersByTimeAsync(1500);
      expect(changed).toHaveBeenCalledTimes(1);
      expect((await indexer.index()).has("smith2020")).toBe(true);
      indexer.dispose();
    } finally {
      jest.useRealTimers();
    }
  });
});
