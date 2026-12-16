/** What a host provides to add and read sources, how each add ends, and the one write path every kind goes through. */
import type { PaperRecord } from "../../model/index.js";
import { formatError, isAbortError } from "../../errors/index.js";
import { BuildCancelled, ProcessTimedOut } from "../../latex/node/index.js";
import { createCiteKey, createPaper, type CreatePaperInput, type ImportDeps, type MutationContext } from "../../library/index.js";
import { normalizeDescription, type SourceDetails } from "../details.js";
import type { SourceErrorCode } from "../errorCode.js";
import type { SourceKind } from "../kind.js";
import type { PageRequest } from "./pageRequest.js";

const MODULE = "sources";

export interface SourceLimits {
  /** Largest checkout of a repo, and largest download for it, in bytes. */
  repoBytes: number;
  repoFiles: number;
  /** Largest file readSnapshotFile returns. */
  readBytes: number;
  /** Dataset files up to this size are copied into the item's folder; larger ones are only recorded. */
  storedFileBytes: number;
  datasetFiles: number;
  pageBytes: number;
  transcriptBytes: number;
}

const MIB = 1024 * 1024;

export const DEFAULT_SOURCE_LIMITS: Readonly<SourceLimits> = {
  repoBytes: 500 * MIB, repoFiles: 50_000, readBytes: 2 * MIB, storedFileBytes: 25 * MIB, datasetFiles: 5000, pageBytes: 20 * MIB, transcriptBytes: 100 * MIB,
};

/** Resolves a host name to its addresses. */
export type HostLookup = (host: string) => Promise<ReadonlyArray<{ address: string; family: number }>>;

/** What reading a source needs; nothing in it can write to the library. */
export interface SourceReadEnv {
  /** The absolute library folder; the device-local folders are named by its key. */
  libraryRoot: string;
  limits?: Partial<SourceLimits>;
  /** `process.env` when absent; read for the device folders and passed to git without its GIT_ variables. */
  processEnv?: NodeJS.ProcessEnv;
  /** The system resolver when absent. */
  lookup?: HostLookup;
  /**
   * Whether a repo on a private network (a company's GitLab) may be fetched. "refuse" where an agent asks for the download;
   * absent where the user does. This computer itself, link-local and metadata addresses are refused always.
   */
  privateOrigins?: "refuse";
}

export interface SourcesEnv extends SourceReadEnv {
  /** Its file system works on absolute paths of this computer. */
  ctx: MutationContext;
  /** The same as for PDF imports: the identity check, the taken ids and, for a book's PDF, the parser. */
  deps: Pick<ImportDeps, "findPaper" | "takenIds" | "parse">;
  /** Node's http and https when absent. */
  requestPage?: PageRequest;
}

/** What every add takes besides the fields of its kind. */
export interface AddSourceOptions {
  /** The folder under papers/ the item goes to; papers/ itself when absent. */
  targetDir?: string | undefined;
  tags?: string[] | undefined;
  /** The user's own one-line description; it replaces one found in the source. */
  description?: string | undefined;
  signal?: AbortSignal | undefined;
}

export class SourceError extends Error {
  constructor(readonly code: SourceErrorCode, message: string) {
    super(message);
    this.name = "SourceError";
  }
}

export type AddSourceOutcome =
  /** `notices` are sentences for the user about what was left out; empty when nothing was. */
  | { status: "added"; record: PaperRecord; notices: string[] }
  | { status: "duplicate"; existingId: string }
  | { status: "failed"; code: SourceErrorCode; error: string };

export const limitsOf = (env: SourceReadEnv): SourceLimits => ({ ...DEFAULT_SOURCE_LIMITS, ...env.limits });
export const processEnvOf = (env: SourceReadEnv): NodeJS.ProcessEnv => env.processEnv ?? process.env;

export function toSourceError(error: unknown): SourceError {
  if (error instanceof SourceError) { return error; }
  if (error instanceof BuildCancelled || isAbortError(error)) { return new SourceError("cancelled", "Cancelled"); }
  if (error instanceof ProcessTimedOut || (error instanceof Error && error.name === "TimeoutError")) { return new SourceError("timed-out", "It took too long and was stopped"); }
  return new SourceError("failed", formatError(error));
}

/** Runs an add; a failure is logged and returned, never thrown. */
export async function runAdd(env: SourcesEnv, kind: SourceKind, add: () => Promise<AddSourceOutcome>): Promise<AddSourceOutcome> {
  try {
    return await add();
  } catch (error) {
    const { code, message } = toSourceError(error);
    await env.ctx.logger.log("WARN", MODULE, "A source could not be added", { kind, code, message });
    return { status: "failed", code, error: message };
  }
}

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) { throw new SourceError("cancelled", "Cancelled"); }
}

export interface NewItem {
  kind: SourceKind;
  source?: SourceDetails;
  fields: Pick<PaperRecord, "title"> & Partial<PaperRecord>;
  /** A description taken from the source itself, used when the user gave none. */
  foundDescription?: string | undefined;
  /** What metadata.yaml records as `source`: a file name, or the short name of where the item came from. */
  sourceName: string;
  attachments?: CreatePaperInput["attachments"];
  pdf?: Uint8Array;
}

/** Who wrote a description that was copied out of the source. */
const DESCRIPTION_FROM_SOURCE = "source";

function describe(options: AddSourceOptions, found: string | undefined): Pick<PaperRecord, "description" | "descriptionBy"> {
  const own = normalizeDescription(options.description ?? "");
  if (own) { return { description: own, descriptionBy: "user" }; }
  const taken = normalizeDescription(found ?? "");
  return taken ? { description: taken, descriptionBy: DESCRIPTION_FROM_SOURCE } : {};
}

/** Writes the item's folder through createPaper. */
export async function createItem(env: SourcesEnv, options: AddSourceOptions, item: NewItem): Promise<PaperRecord> {
  throwIfAborted(options.signal);
  const { kind, source, fields } = item;
  const record = await createPaper(env.ctx, env.deps.takenIds(), options.targetDir ?? env.ctx.papersRoot, {
    citeKey: createCiteKey({ ...fields, kind, source }, fields.title),
    fields: {
      ...fields, kind, ...(source ? { source } : {}), ...describe(options, item.foundDescription),
      ...(options.tags?.length ? { tags: options.tags } : {}),
    },
    sourceName: item.sourceName,
    attachments: item.attachments,
    pdf: item.pdf,
  });
  await env.ctx.logger.log("INFO", MODULE, "Source added", { id: record.id, kind });
  return record;
}
