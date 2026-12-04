// Tests the managed pandoc: its pin, the install offer per platform, and resolve under the stored choice of copy.
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ILogger } from "../../../../src/ports/index.js";
import { writeToolPreference } from "../../../../src/latex/node/toolPreferences.js";
import { createManagedPandocProvider, pandocPin } from "../../../../src/writing/project/node/managedPandoc.js";

const logger = { log: jest.fn(async () => undefined), error: jest.fn(async () => undefined) } as unknown as ILogger;
const fetchImpl = jest.fn(async () => new Response("unused", { status: 404 }));

let toolsDir: string;
let pathDir: string;

beforeEach(async () => {
  toolsDir = await mkdtemp(join(tmpdir(), "labshelf-pandoc-tools-"));
  pathDir = await mkdtemp(join(tmpdir(), "labshelf-pandoc-path-"));
});

afterEach(async () => {
  await rm(toolsDir, { recursive: true, force: true });
  await rm(pathDir, { recursive: true, force: true });
});

const provider = (platform: NodeJS.Platform, arch: string, PATH = pathDir) =>
  createManagedPandocProvider({ toolsDir, platform, arch, logger, fetchImpl, env: { PATH } });

async function executable(file: string): Promise<void> {
  await writeFile(file, "#!/bin/sh\n");
  await chmod(file, 0o755);
}

describe("pandocPin", () => {
  it("pins every platform with a 64-hex SHA-256, a release URL and a size", () => {
    const pin = pandocPin();
    expect(Object.keys(pin.platforms).sort()).toEqual(["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "win32-arm64", "win32-x64"]);
    for (const entry of Object.values(pin.platforms)) {
      expect(entry?.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(entry?.url).toContain(`/jgm/pandoc/releases/download/${pin.version}/`);
      expect(entry?.bytes).toBeGreaterThan(0);
    }
  });
});

describe("createManagedPandocProvider", () => {
  it("offers the pinned download where a build exists and nothing elsewhere", () => {
    expect(provider("darwin", "arm64").offer()).toEqual({ version: pandocPin().version, bytes: pandocPin().platforms["darwin-arm64"]?.bytes });
    expect(provider("freebsd", "x64").offer()).toBeUndefined();
  });

  it("resolves the pandoc on PATH when none is managed, and undefined when there is none", async () => {
    if (process.platform === "win32") { return; }
    expect(await provider("linux", "x64").resolve()).toBeUndefined();
    await executable(join(pathDir, "pandoc"));
    expect(await provider("linux", "x64").resolve()).toBe(join(pathDir, "pandoc"));
  });

  it("resolves pandoc under the stored choice: PATH first under Automatic, the managed one under LabShelf", async () => {
    if (process.platform === "win32") { return; }
    await executable(join(pathDir, "pandoc"));
    const pin = pandocPin();
    const managed = join(toolsDir, "pandoc", pin.version, pin.platforms["linux-x64"]!.executable);
    await mkdir(join(managed, ".."), { recursive: true });
    await executable(managed);
    await writeFile(join(toolsDir, "pandoc", "pandoc-pin.json"), JSON.stringify({ version: pin.version, sha256: pin.platforms["linux-x64"]!.sha256 }));
    expect(await provider("linux", "x64").resolve()).toBe(join(pathDir, "pandoc"));
    await writeToolPreference(toolsDir, "pandoc", "labshelf");
    expect(await provider("linux", "x64").resolve()).toBe(managed);
    await rm(join(pathDir, "pandoc"));
    await writeToolPreference(toolsDir, "pandoc", "system");
    expect(await provider("linux", "x64").resolve()).toBeUndefined();
  });
});
