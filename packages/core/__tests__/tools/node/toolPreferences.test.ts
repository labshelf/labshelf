// Tests the stored choice of copy per tool and the resolution order it gives: tolerant reads, whole-file writes, and pickToolSource, locateTool and findChromium under each choice.
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { findChromium } from "../../../src/decks/node/findChromium.js";
import { readToolPreference, readToolPreferences, writeToolPreference } from "../../../src/latex/node/toolPreferences.js";
import { locateTool } from "../../../src/qmd/compute/node/locateTool.js";
import { pickToolSource } from "../../../src/tools/toolsModel.js";

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "tool-prefs-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe("preferences.json", () => {
  it("reads Automatic for every tool when the file is missing or garbled", async () => {
    expect(await readToolPreference(dir, "tex")).toBe("automatic");
    await writeFile(join(dir, "preferences.json"), "{ not json");
    expect(Object.values(await readToolPreferences(dir))).toEqual(Array(7).fill("automatic"));
  });

  it("ignores unknown values and keeps the known ones", async () => {
    await writeFile(join(dir, "preferences.json"), JSON.stringify({ version: 1, tools: { tex: "system", python: "sometimes", pandoc: "labshelf" } }));
    const read = await readToolPreferences(dir);
    expect([read.tex, read.python, read.pandoc]).toEqual(["system", "automatic", "labshelf"]);
  });

  it("writes one tool's choice whole, leaving no temp file, and omits Automatic", async () => {
    await writeToolPreference(dir, "tex", "system");
    await writeToolPreference(dir, "python", "labshelf");
    await writeToolPreference(dir, "tex", "automatic");
    expect(JSON.parse(await readFile(join(dir, "preferences.json"), "utf8"))).toEqual({ version: 1, tools: { python: "labshelf" } });
    expect(await readdir(dir)).toEqual(["preferences.json"]);
  });
});

describe("resolution order", () => {
  it("picks system first under Automatic and only the named copy otherwise", () => {
    expect(pickToolSource("automatic", true, true)).toBe("system");
    expect(pickToolSource("automatic", false, true)).toBe("labshelf");
    expect(pickToolSource("system", false, true)).toBeUndefined();
    expect(pickToolSource("labshelf", true, false)).toBeUndefined();
    expect(pickToolSource("labshelf", true, true)).toBe("labshelf");
  });

  it("locates python on the system first, the managed one under LabShelf, and the override over both", async () => {
    if (process.platform === "win32") return;
    const bin = join(dir, "bin");
    await mkdir(bin);
    await writeFile(join(bin, "python3"), "#!/bin/sh\n", { mode: 0o755 });
    const managed = async () => "/tools/python/bin/python3";
    const env = { PATH: bin };
    expect(await locateTool("python", { env, platform: "linux", managed })).toBe(join(bin, "python3"));
    expect(await locateTool("python", { env, platform: "linux", managed, preference: "labshelf" })).toBe("/tools/python/bin/python3");
    expect(await locateTool("python", { env: { PATH: "" }, platform: "linux", managed, preference: "system" })).toBeUndefined();
    expect(await locateTool("python", { env, platform: "linux", managed, preference: "labshelf", override: join(bin, "python3") })).toBe(join(bin, "python3"));
  });

  it("finds Chromium under the choice", async () => {
    const base = { env: {}, platform: "linux" as const, homeDir: dir, exists: async (path: string) => path === "/usr/bin/chromium", which: async () => undefined, managed: async () => "/tools/chrome" };
    expect(await findChromium(base)).toEqual({ path: "/usr/bin/chromium", source: "system" });
    expect(await findChromium({ ...base, preference: "labshelf" })).toEqual({ path: "/tools/chrome", source: "managed" });
    expect(await findChromium({ ...base, preference: "system", exists: async () => false })).toBeUndefined();
  });
});
