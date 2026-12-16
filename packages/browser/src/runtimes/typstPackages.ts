// Typst Universe packages for the page's compiler: each `@preview/name:version` a project or a package imports is downloaded once from
// packages.typst.org, kept in Cache Storage (a published version never changes) and unpacked in memory.
import { readTarGz } from "@labshelf/core";
import { findPackageSpecs, type PackageSpec } from "./typstInputs.js";

const REGISTRY = "https://packages.typst.org/preview/";
const CACHE = "labshelf-typst-packages";
/** Far over the largest package. */
const MAX_PACKAGE_BYTES = 256 * 1024 * 1024;

const keyOf = ({ name, version }: PackageSpec): string => `${name}:${version}`;

async function download(spec: PackageSpec): Promise<Map<string, Uint8Array>> {
  const url = `${REGISTRY}${spec.name}-${spec.version}.tar.gz`;
  const cache = typeof caches === "undefined" ? undefined : await caches.open(CACHE).catch(() => undefined);
  let response = await cache?.match(url);
  if (!response) {
    response = await fetch(url);
    if (!response.ok) { throw new Error(response.status === 404 ? "it is not on Typst Universe" : `HTTP ${response.status}`); }
    await cache?.put(url, response.clone()).catch(() => undefined);
  }
  const entries = await readTarGz(new Uint8Array(await response.arrayBuffer()), MAX_PACKAGE_BYTES);
  return new Map(entries.filter(({ kind }) => kind === "file").map(({ path, bytes }) => [path, bytes]));
}

export interface TypstPackages {
  /** Downloads every package `files` import and the packages those import; @returns why each package a project file names could not be read, by `name:version`. */
  load(files: ReadonlyMap<string, Uint8Array>): Promise<Map<string, string>>;
  /** The files of a loaded package by path inside it, or undefined. */
  get(spec: Omit<PackageSpec, "line">): ReadonlyMap<string, Uint8Array> | undefined;
}

export function createTypstPackages(): TypstPackages {
  const loaded = new Map<string, Map<string, Uint8Array>>();
  const loadAll = async (specs: readonly PackageSpec[], failures: Map<string, string>, tried: Set<string>): Promise<void> => {
    await Promise.all(specs.map(async (spec) => {
      const key = keyOf(spec);
      if (spec.namespace !== "preview" || tried.has(key)) { return; }
      tried.add(key);
      let files = loaded.get(key);
      try { files ??= await download(spec); }
      catch (error) { failures.set(key, error instanceof Error ? error.message : String(error)); return; }
      loaded.set(key, files);
      // A package's own manuals name packages its code never imports, so a failure in there is left to the compiler.
      await loadAll([...files].flatMap(([path, bytes]) => path.endsWith(".typ") ? findPackageSpecs(bytes) : []), new Map(), tried);
    }));
  };
  return {
    async load(files) {
      const failures = new Map<string, string>();
      await loadAll([...files].flatMap(([path, bytes]) => path.endsWith(".typ") ? findPackageSpecs(bytes) : []), failures, new Set());
      return failures;
    },
    get: (spec) => spec.namespace === "preview" ? loaded.get(`${spec.name}:${spec.version}`) : undefined,
  };
}
