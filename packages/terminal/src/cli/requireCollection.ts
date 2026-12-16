// Turns the folder a command names into a collection of the opened library.
import type { AppContext } from "../compositionRoot.js";
import { UsageError } from "./usage.js";

/**
 * @returns the collection's path relative to papers/, "" for the library root
 * @throws UsageError when the library has no such collection
 */
export function requireCollection(ctx: AppContext, raw: string | undefined): string {
  const rel = (raw ?? "").replace(/^papers\/?/, "").replace(/^\/+|\/+$/g, "");
  if (!ctx.store.collection(rel)) { throw new UsageError(`No collection "${raw}"`); }
  return rel;
}
