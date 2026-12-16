/** Pairs the files of two versions of a source that only changed their path. */

/**
 * The new path by old path of every file that is gone from its path and whose content stands at exactly one new place. A
 * path that still exists is never renamed, whatever it holds now. A content that several files shared, or that now stands
 * in several new places, gives no pair; neither does a file edited as it moved.
 * @param oldFiles content hash by path, as `newFiles`; both must use the same hash
 * @param newPaths every path of the new version, when `newFiles` holds only some of them
 */
export function findRenames(
  oldFiles: ReadonlyMap<string, string>, newFiles: ReadonlyMap<string, string>, newPaths: ReadonlySet<string> = new Set(newFiles.keys()),
): Map<string, string> {
  const left = groupMissing(oldFiles, newFiles);
  const arrived = groupMissing(newFiles, oldFiles);
  const renames = new Map<string, string>();
  for (const [hash, from] of left) {
    const to = arrived.get(hash);
    if (from.length === 1 && to?.length === 1 && !newPaths.has(from[0]!)) { renames.set(from[0]!, to[0]!); }
  }
  return renames;
}

/** The paths by content hash of the files that do not have the same content at the same path on the other side. */
function groupMissing(files: ReadonlyMap<string, string>, others: ReadonlyMap<string, string>): Map<string, string[]> {
  const paths = new Map<string, string[]>();
  for (const [path, hash] of files) {
    if (others.get(path) === hash) { continue; }
    const same = paths.get(hash);
    if (same) { same.push(path); } else { paths.set(hash, [path]); }
  }
  return paths;
}
