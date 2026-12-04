// Builds the reader's equation port for VS Code: the arXiv source over an e-print cache in the library folder, then the pix2tex source and its install when the host supplies them, then the AI vision source over the host's AI settings, each behind its Read images switch; the AI key offer is true while the AI method has no usable connection.
import {
  EPRINT_CACHE_DIR, SOURCE_FACTS_SUFFIX, createAiVisionSource, createPaperSourceFacts, createArxivEquationSource, createEquationExtractor, gateEquationSource,
  type AiCredentialStore, type AiFetch, type AiSettings, type EprintCache, type EquationPort, type EquationSource, type FetchLike, type ILogger, type LibraryFileSystem, type PaperRecord,
  type PaperSourceFactsPort, type Pix2texState,
} from "@labshelf/core";

export interface EquationPortDeps {
  /** The adapter of the open library, which the cache writes through. */
  fs: Pick<LibraryFileSystem, "stat" | "readFile" | "writeFile" | "ensureDir">;
  join: (base: string, ...segments: string[]) => string;
  /** The library folder; the e-prints live under its `.research/sources/arxiv/`. */
  root: string;
  /** Reads a paper's record from the library; undefined for an unknown paper. */
  recordOf(paperId: string): Promise<Pick<PaperRecord, "doi" | "url"> | undefined>;
  logger: ILogger;
  /** The extension version, for the User-Agent arXiv sees. */
  version: string;
  /** The pix2tex of this host; absent where it cannot run (the browser reader). */
  pix2tex?: Pix2texHost;
  /** The AI settings and keys of this host; the AI source runs over them. */
  ai?: AiKeyHost;
}

/** What the port needs of the AI settings: the keys, the settings read before each request, whether the AI method can be used now, and where a key is added. */
export interface AiKeyHost {
  credentials: AiCredentialStore;
  settings(): Promise<AiSettings>;
  /** Whether the Read images AI method has a connection it can use; answers from memory, so it answers at once. */
  usable(): boolean;
  /** Opens the AI settings, where a key is added; true when the user can add one there. */
  addKey(): Promise<boolean>;
}

/** What the port and Settings need of pix2tex: its source, whether to offer the install, the install, whether it is there, and a read of one PNG. */
export interface Pix2texHost {
  source: EquationSource;
  offer(): Promise<"install" | "none">;
  install: NonNullable<EquationPort["installPix2tex"]>;
  /** Installed (the managed one or a Python that has it), missing, or unsupported on this machine. */
  status(): Promise<Extract<Pix2texState, "installed" | "missing" | "unsupported">>;
  /** Reads one equation PNG, as the Settings test does with the sample. */
  read(png: Uint8Array): Promise<string | undefined>;
}

// An old-style arXiv id has a slash (hep-th/9901001), which must not become a folder.
const cacheFileName = (arxivId: string, suffix: string): string => `${arxivId.replace(/[^A-Za-z0-9._-]/g, "_")}${suffix}`;

/** The arXiv e-print cache under the library's `.research/sources/arxiv/`, shared by the equation port, "From paper…" and the reader's source facts; `suffix` names the kind of file (`.eprint` raw e-prints, SOURCE_FACTS_SUFFIX parsed facts). */
export function createEprintCache(deps: Pick<EquationPortDeps, "fs" | "join" | "root">, suffix = ".eprint"): EprintCache {
  const dir = deps.join(deps.root, ...EPRINT_CACHE_DIR.split("/"));
  const fileOf = (arxivId: string) => deps.join(dir, cacheFileName(arxivId, suffix));
  return {
    async read(arxivId) {
      const file = fileOf(arxivId);
      return (await deps.fs.stat(file))?.isFile ? deps.fs.readFile(file) : undefined;
    },
    async write(arxivId, bytes) {
      await deps.fs.ensureDir(dir);
      await deps.fs.writeFile(fileOf(arxivId), bytes);
    },
  };
}

/** The global fetch with the User-Agent arXiv sees for this extension version. */
export function userAgentFetch(version: string): FetchLike {
  return (url, init) => globalThis.fetch(url, { ...init, headers: { ...init?.headers, "User-Agent": `LabShelf-VSCode/${version}` } });
}

/** The reader's source facts over the library's e-print cache; the facts JSON sits beside each e-print. */
export function createVsCodeSourceFacts(deps: Pick<EquationPortDeps, "fs" | "join" | "root" | "logger" | "version">): PaperSourceFactsPort {
  return createPaperSourceFacts({
    fetch: userAgentFetch(deps.version), eprints: createEprintCache(deps), facts: createEprintCache(deps, SOURCE_FACTS_SUFFIX), logger: deps.logger,
  });
}

/** The global fetch the AI providers are called through: GET or POST, with a body only when the request has one. */
export const postFetch: AiFetch = (url, init) => globalThis.fetch(url, {
  method: init.method, headers: init.headers, ...(init.body !== undefined ? { body: init.body } : {}), ...(init.signal ? { signal: init.signal } : {}),
});

/** @returns the port the reader extracts equations through: the arXiv source, then pix2tex and the AI vision source when the host has them, each behind its switch; the AI key is offered while the AI method has no usable connection. */
export function createVsCodeEquationPort(deps: EquationPortDeps): EquationPort {
  const { pix2tex, ai } = deps;
  const readImages = async (): Promise<AiSettings["readImages"] | undefined> => (ai ? (await ai.settings()).readImages : undefined);
  const isOn = (method: "arxiv" | "pix2tex") => async (): Promise<boolean> => (await readImages())?.[method] ?? true;
  const arxiv = createArxivEquationSource({ recordOf: deps.recordOf, fetch: userAgentFetch(deps.version), cache: createEprintCache(deps), logger: deps.logger });
  const sources: EquationSource[] = [gateEquationSource(arxiv, isOn("arxiv"))];
  if (pix2tex) { sources.push(gateEquationSource(pix2tex.source, isOn("pix2tex"))); }
  if (ai) { sources.push(createAiVisionSource({ settings: ai.settings, credentials: ai.credentials, fetch: postFetch, logger: deps.logger })); }
  const offerPix2tex = async (): Promise<"install" | "none"> => (pix2tex && (await isOn("pix2tex")()) ? pix2tex.offer() : "none");
  return createEquationExtractor({
    sources,
    offers: { pix2tex: offerPix2tex, aiKey: () => (ai ? !ai.usable() : false) },
    logger: deps.logger,
    ...(pix2tex ? { installPix2tex: pix2tex.install } : {}),
    ...(ai ? { addAiKey: () => ai.addKey() } : {}),
  });
}
