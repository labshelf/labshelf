// `labshelf add-source <kind> …`: adds a repo, web page, dataset, transcript, talk or book to the library.
import { promises as fs } from "node:fs";
import * as path from "node:path";

import { describeSourceError } from "@labshelf/core";
import {
  addBook, addDataset, addRepo, addTalk, addTranscript, addWeb, type AddSourceOptions, type AddSourceOutcome, type SourcesEnv,
} from "@labshelf/core/node";

import type { AppContext } from "../compositionRoot.js";
import { resolveHomePath } from "../platform/index.js";
import { readStringFlag, type CliArgs } from "./args.js";
import { abortOnInterrupt } from "./migrationCommands.js";
import { requireCollection } from "./requireCollection.js";
import { UsageError, type Output } from "./usage.js";

/** The add functions of the core, replaced in tests so none reaches the network. */
export interface AddSourceDeps { addRepo: typeof addRepo; addWeb: typeof addWeb; signal?: AbortSignal | undefined }

interface SourceInput { targets: string[]; title: string | undefined; ref: string | undefined; options: AddSourceOptions }
type Adder = (env: SourcesEnv, input: SourceInput, deps: AddSourceDeps) => Promise<AddSourceOutcome>;

const USAGE = "Usage: labshelf add-source <repo|web|dataset|transcript|talk|book> <address, file or folder> [--title <text>] [--description <text>] [--ref <branch|tag|commit>] [--folder <collection>]";

const localPath = (target: string): string => path.resolve(resolveHomePath(target));

function requireOne(kind: string, targets: readonly string[], what: string): string {
  const [target, ...extra] = targets;
  if (target === undefined || extra.length > 0) { throw new UsageError(`add-source ${kind} takes ${what}. ${USAGE}`); }
  return target;
}

function requireTitle(kind: string, title: string | undefined): string {
  if (title === undefined) { throw new UsageError(`add-source ${kind} needs --title <text>`); }
  return title;
}

async function addDatasetFrom(env: SourcesEnv, { targets, title, options }: SourceInput): Promise<AddSourceOutcome> {
  if (targets.length === 0) { throw new UsageError(`add-source dataset takes one folder, or one or more files. ${USAGE}`); }
  const named = requireTitle("dataset", title);
  const paths = targets.map(localPath);
  const stats = await Promise.all(paths.map((file) => fs.stat(file).catch(() => undefined)));
  const absent = paths.find((_, index) => stats[index] === undefined);
  if (absent !== undefined) { throw new UsageError(`${absent} does not exist`); }
  const folders = stats.filter((stat) => stat?.isDirectory()).length;
  if (folders > 0 && paths.length > 1) { throw new UsageError("A dataset is one folder, or files, not both"); }
  return addDataset(env, { ...options, title: named, ...(folders > 0 ? { folder: paths[0]! } : { files: paths }) });
}

const ADDERS: Readonly<Record<string, Adder>> = {
  repo: (env, { targets, title, ref, options }, deps) => {
    // The title comes from the repository; a flag that would be dropped is refused instead.
    if (title !== undefined) { throw new UsageError("A repository takes its title from its own files; change it in LabShelf after adding it"); }
    return deps.addRepo(env, { ...options, origin: requireOne("repo", targets, "one https address"), ref });
  },
  web: (env, { targets, title, options }, deps) => deps.addWeb(env, { ...options, url: requireOne("web", targets, "one address"), title }),
  dataset: addDatasetFrom,
  transcript: (env, { targets, title, options }) => addTranscript(env, { ...options, file: localPath(requireOne("transcript", targets, "one file")), title }),
  talk: (env, { targets, title, options }) => {
    const url = targets.length === 0 ? undefined : requireOne("talk", targets, "at most one address");
    return addTalk(env, { ...options, title: requireTitle("talk", title), url });
  },
  book: (env, { targets, title, options }) => {
    const pdf = targets.length === 0 ? undefined : localPath(requireOne("book", targets, "at most one PDF file"));
    return addBook(env, { ...options, title: pdf === undefined ? requireTitle("book", title) : title, pdf });
  },
};

/** The text after a value flag; a flag without one is a mistake, not an empty value. */
function textFlag(flags: CliArgs["flags"], name: string): string | undefined {
  const value = readStringFlag(flags, name)?.trim();
  if (flags[name] !== undefined && !value) { throw new UsageError(`--${name} needs a value`); }
  return value;
}

function report(outcome: AddSourceOutcome, io: Output): number {
  switch (outcome.status) {
    case "added":
      io.out(`added  ${outcome.record.id}  ${outcome.record.title}`);
      for (const notice of outcome.notices) { io.err(notice); }
      return 0;
    case "duplicate":
      io.out(`exists ${outcome.existingId}`);
      return 0;
    case "failed":
      io.err(`failed: ${describeSourceError(outcome.code, outcome.error)}`);
      return outcome.code === "cancelled" ? 130 : 1;
  }
}

/**
 * @returns the exit code: 0 when the source was added or the library already had it, 1 when it could not be added, 130 when cancelled
 * @throws UsageError when the kind, what to add or a flag is wrong
 */
export async function runAddSource(ctx: AppContext, args: CliArgs, io: Output, deps: AddSourceDeps = { addRepo, addWeb }): Promise<number> {
  const [kind = "", ...targets] = args.positionals;
  const add = Object.hasOwn(ADDERS, kind) ? ADDERS[kind] : undefined;
  if (!add) { throw new UsageError(kind === "" ? USAGE : `Unknown kind of source "${kind}". ${USAGE}`); }
  const ref = textFlag(args.flags, "ref");
  if (ref !== undefined && kind !== "repo") { throw new UsageError("--ref is only for a repository"); }
  const input = { targets, title: textFlag(args.flags, "title"), ref, description: textFlag(args.flags, "description") };
  const targetDir = ctx.paths.collectionDir(requireCollection(ctx, textFlag(args.flags, "folder")));
  const { controller, release } = abortOnInterrupt(deps.signal);
  try {
    return report(await add(ctx.papers.sourcesEnv(), { ...input, options: { targetDir, description: input.description, signal: controller.signal } }, deps), io);
  } finally {
    release();
    await ctx.store.reload();
  }
}
