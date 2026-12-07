// The Helper's site management flags: list and revoke paired sites, list and forget the library folders a site added.
// Output is plain text, one line per entry; a pairing's secret and its hash are never printed.
import type { FolderRegistry, SitePairingStore } from "@labshelf/core/helper/node";

export const PAIRINGS_COMMAND_FLAGS = ["--pairings", "--revoke", "--folders", "--forget-folder"] as const;

export interface PairingsCommandDeps {
  pairing: SitePairingStore;
  folders: FolderRegistry;
  /** One call per output line. */
  out(line: string): void;
  /** One call per error line. */
  err(line: string): void;
}

/** Revokes everything with this argument instead of an id. */
const REVOKE_ALL = "all";

async function listPairings({ pairing, out }: PairingsCommandDeps): Promise<number> {
  const pairings = await pairing.list();
  if (pairings.length === 0) { out("No paired sites."); return 0; }
  for (const entry of pairings) {
    out(`${entry.id}\t${entry.label}\t${entry.origin}\tcreated ${entry.createdAt}\tlast seen ${entry.lastSeenAt}`);
  }
  return 0;
}

async function revoke(target: string | undefined, { pairing, out, err }: PairingsCommandDeps): Promise<number> {
  if (target === undefined) { err("--revoke needs a pairing id or \"all\"."); return 1; }
  if (target === REVOKE_ALL) {
    const all = await pairing.list();
    await Promise.all(all.map((entry) => pairing.remove(entry.id)));
    out(`Revoked ${all.length} pairing${all.length === 1 ? "" : "s"}.`);
    return 0;
  }
  if (!(await pairing.remove(target))) { err(`No pairing has the id ${target}.`); return 1; }
  out(`Revoked pairing ${target}.`);
  return 0;
}

async function listFolders({ folders, out }: PairingsCommandDeps): Promise<number> {
  const entries = await folders.list();
  if (entries.length === 0) { out("No registered folders."); return 0; }
  for (const entry of entries) {
    out(`${entry.id}\t${entry.name}\t${(await folders.resolve(entry.id)) ?? ""}`);
  }
  return 0;
}

async function forgetFolder(id: string | undefined, { folders, out, err }: PairingsCommandDeps): Promise<number> {
  if (id === undefined) { err("--forget-folder needs a folder id."); return 1; }
  if (!(await folders.remove(id))) { err(`No folder is registered under the id ${id}.`); return 1; }
  out(`Forgot folder ${id}.`);
  return 0;
}

/** Runs one of {@link PAIRINGS_COMMAND_FLAGS}; `argv` is the flag and its argument. Returns the process exit code. */
export function runPairingsCommand(argv: readonly string[], deps: PairingsCommandDeps): Promise<number> {
  const [flag, argument] = argv;
  switch (flag) {
    case "--pairings": return listPairings(deps);
    case "--revoke": return revoke(argument, deps);
    case "--folders": return listFolders(deps);
    case "--forget-folder": return forgetFolder(argument, deps);
    default: deps.err(`Unknown option ${flag ?? ""}.`); return Promise.resolve(1);
  }
}
