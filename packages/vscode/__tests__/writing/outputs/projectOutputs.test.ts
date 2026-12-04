// Tests one project's linked outputs on this machine: files confined to the project folder, and the host told after each write of the outputs file.
import { OUTPUTS_FILE_PATH } from "@labshelf/core";

import { openProjectOutputs, type OutputSourceHost } from "../../../src/writing/outputs/projectOutputs";

const project = { kind: "ready", folder: "/p", location: "external", settings: { id: "p1", format: "latex" }, main: "main.tex" } as never;

function create() {
  const written = new Map<string, Uint8Array>();
  const fs = {
    readFile: jest.fn(async (file: string) => written.get(file) ?? new Uint8Array()),
    writeFile: jest.fn(async (file: string, bytes: Uint8Array) => { written.set(file, bytes); }),
    exists: jest.fn(async (file: string) => written.has(file)),
    ensureDir: jest.fn(async () => {}),
  };
  const host = { portFor: jest.fn(() => ({}) as never), onDidChange: jest.fn() as never, outputsWritten: jest.fn(async () => {}) } satisfies OutputSourceHost;
  const outputs = openProjectOutputs(host, project, fs as never, (...parts) => parts.join("/"));
  return { host, outputs, written };
}

describe("openProjectOutputs", () => {
  it("tells the host after the outputs file is written, so labshelf-values.tex follows a Run or Update", async () => {
    const { host, outputs, written } = create();
    await outputs.files.writeBytes("outputs/sim/results/summary.json", new TextEncoder().encode("{}"));
    expect(host.outputsWritten).not.toHaveBeenCalled();
    await outputs.files.writeBytes(OUTPUTS_FILE_PATH, new TextEncoder().encode("{}"));
    expect(written.has(`/p/${OUTPUTS_FILE_PATH}`)).toBe(true);
    expect(host.outputsWritten).toHaveBeenCalledWith(project);
    expect(host.portFor).toHaveBeenCalledWith("p1");
  });

  it("refuses a path outside the project folder", async () => {
    await expect(create().outputs.files.writeBytes("../x.json", new Uint8Array())).rejects.toThrow("outside the project");
  });
});
