/** @jest-environment jsdom */
// Tests the Tools and Caches cards: the copy in use and both copies, the choice, the actions, Remove's confirm with the space it frees and its In use refusal, progress, and the cache rows.
import { mountCachesCard, mountToolsCard } from "../../../src/settingsTab/dom/toolsCards.js";
import type { ToolsPort, ToolsState, ToolStatus } from "../../../src/tools/toolsModel.js";

const TEX: ToolStatus = {
  id: "tex", name: "TeX", preference: "automatic", inUse: "system", locked: false,
  system: { path: "/Library/TeX/texbin/latexmk", version: "TeX Live 2025" },
  labshelf: { installed: true, installable: true, version: "TinyTeX 2026", bytes: 400 * 1024 * 1024, folder: "/tools/tex" },
  actions: ["reinstall", "remove", "installAllPackages", "test", "reveal"],
};

function harness(state: ToolsState) {
  const calls: unknown[][] = [];
  let push: (next: ToolsState) => void = () => undefined;
  const port: ToolsPort = {
    watch: (listener) => { push = listener; listener(state); return () => undefined; },
    refresh: async () => undefined,
    setPreference: async (...args) => { calls.push(["preference", ...args]); },
    run: async (...args) => { calls.push(["run", ...args]); },
    clearCache: async (id) => { calls.push(["clear", id]); },
    listLibraries: async (id) => { calls.push(["libraries", id]); },
    changeLibrary: async (...args) => { calls.push(["library", ...args]); },
  };
  return { port, calls, push: (next: ToolsState) => push(next) };
}

const base: ToolsState = { tools: [TEX], caches: [], toolsDir: "/tools", activity: {} };

describe("Tools card", () => {
  it("shows the copy in use, both copies, the TeX order note, and saves a choice", () => {
    const { port, calls } = harness(base);
    const root = document.createElement("div");
    mountToolsCard(root, port);
    const row = root.querySelector('[data-tool="tex"]')!;
    expect(row.textContent).toContain("In use: system TeX Live 2025 at /Library/TeX/texbin/latexmk");
    expect(row.textContent).toContain("LabShelf: TinyTeX 2026 · 400.0 MB");
    expect(row.textContent).toContain("A system TeX was found, so builds use it.");
    expect(row.textContent).toContain("System or LabShelf?");
    row.querySelector<HTMLButtonElement>('[data-value="labshelf"]')!.click();
    expect(calls).toContainEqual(["preference", "tex", "labshelf"]);
    row.querySelector<HTMLButtonElement>('[data-action="test"]')!.click();
    expect(calls).toContainEqual(["run", "tex", "test"]);
  });

  it("asks before Remove with the space it frees, and runs it only on confirm", () => {
    const { port, calls } = harness(base);
    const root = document.createElement("div");
    mountToolsCard(root, port);
    root.querySelector<HTMLButtonElement>('[data-action="remove"]')!.click();
    expect(calls).toEqual([]);
    expect(root.querySelector(".st-tool-confirm")?.textContent).toContain("This frees 400.0 MB.");
    root.querySelector<HTMLButtonElement>('[data-confirm="yes"]')!.click();
    expect(calls).toEqual([["run", "tex", "remove"]]);
  });

  it("disables Remove with In use while locked, and shows progress while running", () => {
    const { port, push } = harness({ ...base, tools: [{ ...TEX, locked: true }] });
    const root = document.createElement("div");
    mountToolsCard(root, port);
    const remove = root.querySelector<HTMLButtonElement>('[data-action="remove"]')!;
    expect(remove.disabled).toBe(true);
    expect(remove.title).toBe("In use");
    push({ ...base, activity: { tex: { state: "running", action: "installAllPackages", message: "Installing every package", fraction: 0.4 } } });
    expect(root.querySelector<HTMLProgressElement>("progress")?.value).toBeCloseTo(0.4);
    push({ ...base, activity: { tex: { state: "done", action: "test", ok: false, text: "TeX failed" } } });
    expect(root.querySelector('[data-tone="error"]')?.textContent).toContain("TeX failed");
  });
});

describe("Caches card", () => {
  it("lists caches with sizes and clears one or all", () => {
    const { port, calls } = harness({ ...base, caches: [{ id: "ocr", label: "OCR language data", description: "", path: "/c", bytes: 2048 }] });
    const root = document.createElement("div");
    mountCachesCard(root, port);
    expect(root.querySelector('[data-cache="ocr"]')?.textContent).toContain("2 KB");
    root.querySelector<HTMLButtonElement>('[data-cache="ocr"] button')!.click();
    root.querySelector<HTMLButtonElement>('button[data-cache="all"]')!.click();
    expect(calls).toEqual([["clear", "ocr"], ["clear", "all"]]);
  });
});

describe("Tools card, libraries and guides", () => {
  const PYTHON: ToolStatus = {
    id: "python", name: "Python", preference: "labshelf", inUse: "labshelf", locked: false, capabilities: { libraries: true },
    labshelf: { installed: true, installable: true, version: "3.12.16", bytes: 100, folder: "/tools/python", path: "/tools/python/bin/python3" },
    actions: ["reinstall", "remove", "test", "reveal"],
  };
  const PIX2TEX: ToolStatus = { id: "pix2tex", name: "pix2tex", locked: false, inUse: "labshelf", labshelf: { installed: true, installable: true }, actions: ["test"] };

  it("lists libraries when opened, filters them, installs a valid name and removes after a confirm", () => {
    const state: ToolsState = { ...base, tools: [PYTHON], libraries: { python: { source: "labshelf", canChange: true, libraries: [{ name: "numpy", version: "2.1" }, { name: "sympy", version: "1.14" }] } } };
    const { port, calls, push } = harness({ ...base, tools: [PYTHON] });
    const root = document.createElement("div");
    mountToolsCard(root, port);
    const details = root.querySelector<HTMLDetailsElement>('[data-libraries="python"]')!;
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
    expect(calls).toContainEqual(["libraries", "python"]);
    push(state);
    const filter = root.querySelector<HTMLInputElement>("[data-library-filter]")!;
    filter.value = "num";
    filter.dispatchEvent(new Event("input"));
    expect([...root.querySelectorAll("[data-library]")].map((item) => item.getAttribute("data-library"))).toEqual(["numpy"]);
    const field = root.querySelector<HTMLInputElement>("[data-library-install]")!;
    field.value = "x; rm -rf /";
    root.querySelector<HTMLButtonElement>('[data-library-action="install"]')!.click();
    expect(calls.some((call) => call[0] === "library")).toBe(false);
    field.value = "pandas";
    root.querySelector<HTMLButtonElement>('[data-library-action="install"]')!.click();
    expect(calls).toContainEqual(["library", "python", "install", "pandas"]);
    root.querySelector<HTMLButtonElement>('[data-library="numpy"] [data-library-action="remove"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-library="numpy"] [data-confirm="yes"]')!.click();
    expect(calls).toContainEqual(["library", "python", "remove", "numpy"]);
  });

  it("warns before removing LabShelf's Python that pix2tex depends on it", () => {
    const { port } = harness({ ...base, tools: [PYTHON, PIX2TEX] });
    const root = document.createElement("div");
    mountToolsCard(root, port);
    root.querySelector<HTMLButtonElement>('[data-tool="python"] [data-action="remove"]')!.click();
    expect(root.querySelector('[data-tool="python"] [role="alertdialog"]')!.textContent).toContain("pix2tex's environment depends on it");
  });

  it("guides the Wolfram Engine install without downloading it", () => {
    const WOLFRAM: ToolStatus = {
      id: "wolfram", name: "Wolfram (Mathematica)", locked: false, inUse: "system", capabilities: { guide: "wolframEngine" },
      system: { path: "/usr/local/bin/wolframscript" }, labshelf: { installed: false, installable: false }, actions: ["activate", "checkLicence", "test", "reveal"],
    };
    const { port, calls } = harness({ ...base, tools: [WOLFRAM] });
    const root = document.createElement("div");
    mountToolsCard(root, port);
    const guide = root.querySelector('[data-guide="wolframEngine"]')!;
    expect(guide.querySelector('a[href="https://www.wolfram.com/engine/"]')).not.toBeNull();
    expect(guide.querySelector('a[href="https://legal.wolfram.com/terms/wolfram-engine/"]')).not.toBeNull();
    expect(guide.textContent).toContain("brew install --cask wolfram-engine");
    guide.querySelector<HTMLButtonElement>('[data-action="activate"]')!.click();
    expect(calls).toContainEqual(["run", "wolfram", "activate"]);
    expect(root.querySelectorAll('[data-tool="wolfram"] [data-action="activate"]')).toHaveLength(1);
  });
});
