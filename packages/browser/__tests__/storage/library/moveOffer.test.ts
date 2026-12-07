// Pins the move out of the trial store: every file is copied and verified in the destination before the location switches and the trial
// store is cleared; a failed destination write leaves the trial store whole and never switches.
import type { ILogger } from "@labshelf/core";
import { moveTrialLibrary } from "../../../src/storage/library/moveOffer";
import { MemoryFolderFs } from "../memoryFolderFs";

const logger: ILogger = { log: async () => undefined, error: async () => undefined } as unknown as ILogger;

function seedTrial(): MemoryFolderFs {
  const trial = new MemoryFolderFs();
  trial.put("papers/a/metadata.yaml", "id: a");
  trial.put("papers/a/paper.pdf", "%PDF-a");
  trial.put("papers/b/metadata.yaml", "id: b");
  trial.put(".research/papers/a/data.json", "{}");
  trial.put("projects/p1/main.tex", "\\documentclass{article}");
  return trial;
}

describe("moveTrialLibrary", () => {
  it("7.2c copies every trial file, verifies it, switches the location and then clears the trial store", async () => {
    const trial = seedTrial();
    const before = new Map(trial.files);
    const destination = new MemoryFolderFs();
    const order: string[] = [];
    const result = await moveTrialLibrary({
      trial, destination, logger,
      switchLocation: async () => {
        order.push("switch");
        // INVARIANT under test: the trial store still holds everything when the location switches.
        expect(trial.files.size).toBe(before.size);
      },
    });
    expect(order).toEqual(["switch"]);
    expect(result.moved.sort()).toEqual(["a", "b"]);
    for (const [path, bytes] of before) expect(destination.files.get(path)).toEqual(bytes);
    expect([...trial.files.keys()]).toEqual([]);
  });

  it("7.2c leaves the trial store intact and does not switch when a destination write fails", async () => {
    const trial = seedTrial();
    const before = new Map(trial.files);
    const destination = new MemoryFolderFs();
    destination.failWriteOn = "papers/b/metadata.yaml";
    const switchLocation = jest.fn(async () => undefined);
    await expect(moveTrialLibrary({ trial, destination, logger, switchLocation })).rejects.toThrow();
    expect(switchLocation).not.toHaveBeenCalled();
    expect(new Map(trial.files)).toEqual(before);
  });

  it("7.2c refuses to switch when a copy reads back a different size", async () => {
    const trial = seedTrial();
    const destination = new MemoryFolderFs();
    destination.corruptWriteOn = "papers/a/paper.pdf";
    const switchLocation = jest.fn(async () => undefined);
    await expect(moveTrialLibrary({ trial, destination, logger, switchLocation })).rejects.toThrow();
    expect(switchLocation).not.toHaveBeenCalled();
    expect(trial.files.size).toBe(5);
  });
});
