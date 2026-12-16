/** Finds a file named relative to a folder without leaving the folder, also through a symbolic link. */
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { errorCode } from "../../errors/index.js";
import { isInside } from "../../path/index.js";
import { nodePathOps } from "../../path/node/index.js";

const ABSENT: ReadonlySet<string | undefined> = new Set(["ENOENT", "ENOTDIR", "ELOOP"]);

/**
 * @param relative a "/"-separated path the caller has passed through checkRelativePath
 * @returns the real path of the regular file, "outside" when it leads out of the folder, or undefined when there is no such file
 */
export async function findFileInside(folder: string, relative: string): Promise<string | "outside" | undefined> {
  try {
    const root = await fs.realpath(folder);
    const target = await fs.realpath(path.join(root, ...relative.split("/")));
    if (!isInside(nodePathOps, root, target)) { return "outside"; }
    return (await fs.stat(target)).isFile() ? target : undefined;
  } catch (error) {
    if (ABSENT.has(errorCode(error))) { return undefined; }
    throw error;
  }
}
