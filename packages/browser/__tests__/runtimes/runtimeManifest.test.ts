// Pins the self-hosted runtimes: the hash manifest, the check over fetched bytes (a differing sha256 is refused before use), and the three runtimes
// loading only from /runtimes/ (no third-party origin).
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { fetchVerified, deriveFetchGuardSource, expectedSha256, listRuntimeFiles, RUNTIME_FILES, RUNTIME_VERSIONS, runtimeUrl } from "../../src/runtimes/runtimeManifest";
import { derivePythonWorkerSource } from "../../src/runtimes/python";
import { createRSession, findRPackages } from "../../src/runtimes/r";

const sha = (bytes: Uint8Array | string): string => createHash("sha256").update(bytes).digest("hex");
const RUNTIMES = join(__dirname, "../../src/runtimes");

describe("the manifest", () => {
  it("pins the versions the runtimes shipped with", () => {
    expect(RUNTIME_VERSIONS).toEqual({ typst: "0.7.0", pyodide: "314.0.7", webr: "0.6.1" });
  });

  it("lists a 64-hex sha256 and a size for every file, each under a pinned name and version", () => {
    const keys = Object.keys(RUNTIME_FILES);
    expect(keys.length).toBeGreaterThan(20);
    for (const key of keys) {
      const [name, version] = key.split("/") as [keyof typeof RUNTIME_VERSIONS, string];
      expect(RUNTIME_VERSIONS[name]).toBe(version);
      expect(RUNTIME_FILES[key]!.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(RUNTIME_FILES[key]!.bytes).toBeGreaterThan(0);
    }
  });

  it("holds the Typst wasm and fonts, Pyodide's core and the packages the runner loads, and WebR's engine", () => {
    expect(expectedSha256("typst", "typst_ts_web_compiler_bg.wasm")).toBe("1fc968438a672366dfec39c96c842c26ed29caff4eb1bcaab19a6c60867de5fd");
    expect(listRuntimeFiles("typst", "fonts/").length).toBeGreaterThanOrEqual(17);
    for (const file of ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"]) { expect(RUNTIME_FILES[`pyodide/314.0.7/${file}`]).toBeDefined(); }
    for (const prefix of ["numpy-", "sympy-", "matplotlib-", "pandas-", "scipy-"]) { expect(listRuntimeFiles("pyodide", prefix).length).toBe(1); }
    for (const file of ["webr.mjs", "webr-worker.js", "R.js", "R.wasm"]) { expect(RUNTIME_FILES[`webr/0.6.1/${file}`]).toBeDefined(); }
  });

  it("holds the R package repository's index and the packages a cell loads", () => {
    const packages = listRuntimeFiles("webr", "repo/bin/emscripten/contrib/4.6/").map((path) => path.slice(path.lastIndexOf("/") + 1));
    expect(packages).toContain("PACKAGES");
    for (const name of ["ggplot2", "dplyr", "lme4", "rlang"]) { expect(packages.filter((file) => file.startsWith(`${name}_`))).toHaveLength(1); }
  });

  it("builds same-origin /runtimes/ URLs", () => {
    expect(runtimeUrl("pyodide", "pyodide.mjs")).toBe("/runtimes/pyodide/314.0.7/pyodide.mjs");
    expect(runtimeUrl("webr")).toBe("/runtimes/webr/0.6.1/");
  });

  it("refuses a file the manifest does not list", () => {
    expect(() => expectedSha256("webr", "nope.js")).toThrow(/not in the runtime manifest/);
  });
});

describe("fetchVerified", () => {
  const good = new TextEncoder().encode("wasm-bytes");
  const withManifest = (path: string, bytes: Uint8Array): (() => void) => {
    const key = `webr/${RUNTIME_VERSIONS.webr}/${path}`;
    const files = RUNTIME_FILES as Record<string, { sha256: string; bytes: number }>;
    files[key] = { sha256: sha(bytes), bytes: bytes.length };
    return () => { delete files[key]; };
  };

  it("returns the bytes when their sha256 matches the manifest", async () => {
    const undo = withManifest("probe.bin", good);
    try {
      const urls: string[] = [];
      const bytes = await fetchVerified("webr", "probe.bin", async (url) => { urls.push(String(url)); return new Response(good); });
      expect(new TextDecoder().decode(bytes)).toBe("wasm-bytes");
      expect(urls).toEqual(["/runtimes/webr/0.6.1/probe.bin"]);
    } finally { undo(); }
  });

  it("refuses bytes whose sha256 differs, naming the file", async () => {
    const undo = withManifest("probe.bin", good);
    try {
      await expect(fetchVerified("webr", "probe.bin", async () => new Response("tampered"))).rejects.toThrow(/probe\.bin.*pinned checksum/);
    } finally { undo(); }
  });

  it("refuses an HTTP error and an unlisted file without fetching it", async () => {
    const undo = withManifest("probe.bin", good);
    try {
      await expect(fetchVerified("webr", "probe.bin", async () => new Response("x", { status: 404 }))).rejects.toThrow(/HTTP 404/);
      const fetchUnlisted = jest.fn();
      await expect(fetchVerified("webr", "unlisted.bin", fetchUnlisted)).rejects.toThrow(/not in the runtime manifest/);
      expect(fetchUnlisted).not.toHaveBeenCalled();
    } finally { undo(); }
  });
});

describe("the fetch guard Pyodide's worker installs", () => {
  const URL_OK = "https://labshelf.org/runtimes/pyodide/314.0.7/pyodide.asm.wasm";
  const run = (real: (input: string) => Promise<Response>) => {
    const scope: { fetch: (input: string) => Promise<Response> } = { fetch: real };
    new Function("self", deriveFetchGuardSource({ [URL_OK]: sha("good") }))(scope);
    return scope.fetch;
  };

  it("passes the bytes of a listed URL whose sha256 matches, typed application/wasm", async () => {
    const response = await run(async () => new Response("good"))(URL_OK);
    expect(await response.text()).toBe("good");
    expect(response.headers.get("content-type")).toBe("application/wasm");
  });

  it("refuses a listed URL whose bytes differ", async () => {
    await expect(run(async () => new Response("evil"))(URL_OK)).rejects.toThrow(/pinned checksum/);
  });

  it("leaves other URLs alone", async () => {
    const response = await run(async () => new Response("any"))("https://labshelf.org/runtimes/pyodide/314.0.7/numpy.whl");
    expect(await response.text()).toBe("any");
  });
});

describe("the runtimes load from /runtimes/ only", () => {
  it("references no third-party origin in any runtime source", () => {
    // Typst Universe packages are sources the compiler reads, not scripts; the CSP lists their registry.
    const allowed: Record<string, string[]> = { "typstPackages.ts": ["https://packages.typst.org/preview/"] };
    for (const file of readdirSync(RUNTIMES, { recursive: true }).map(String).filter((name) => name.endsWith(".ts"))) {
      expect([file, readFileSync(join(RUNTIMES, file), "utf8").match(/https?:\/\/[^\s"'`)]+/g)]).toEqual([file, allowed[file] ?? null]);
    }
  });

  it("points Pyodide's worker at /runtimes/pyodide/<version>/ and guards its wasm, lock file and stdlib", () => {
    const source = derivePythonWorkerSource("https://labshelf.org");
    expect(source).toContain("https://labshelf.org/runtimes/pyodide/314.0.7/");
    for (const file of ["pyodide.asm.wasm", "pyodide-lock.json", "python_stdlib.zip"]) {
      expect(source).toContain(`"https://labshelf.org/runtimes/pyodide/314.0.7/${file}":"${expectedSha256("pyodide", file)}"`);
    }
    expect(source).not.toMatch(/jsdelivr|cdn/i);
  });

  it("fails an R session whose WebR file does not match the manifest, before running anything", async () => {
    const urls: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => { urls.push(String(input)); return new Response("tampered"); }) as typeof fetch;
    const session = createRSession();
    try {
      await expect(session.run({ code: "1+1", language: "r", noteKey: "n" })).rejects.toThrow(/pinned checksum/);
      expect(urls.length).toBeGreaterThan(0);
      for (const url of urls) { expect(url).toMatch(/^\/runtimes\/webr\/0\.6\.1\//); }
    } finally { globalThis.fetch = real; session.dispose(); }
  });
});

describe("findRPackages", () => {
  it("names the packages the code loads, not those in comments", () => {
    expect(findRPackages('library(dplyr)\n# library(old)\nrequire("MASS"); if (requireNamespace(\'tidyr\')) tidyr::pivot_longer(x)\nggplot2::qplot(1)')).toEqual(["dplyr", "MASS", "tidyr", "ggplot2"]);
  });
});
