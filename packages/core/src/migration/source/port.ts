/** The read-only port every migration source implements: a zip, a picked browser folder or a folder on disk. Paths are POSIX, relative to the source root; '' is the root. */

export interface MigrationEntry { name: string; kind: "file" | "directory" }

export interface MigrationSource { readonly name: string; list(dir: string): Promise<MigrationEntry[]>; read(path: string): Promise<Uint8Array>; stat(path: string): Promise<{ kind: "file" | "directory"; size: number } | undefined> }

/** @returns the root-relative path with `.` and empty segments dropped and `..` resolved; throws 'Outside the import folder' when it climbs above the root or is absolute. */
export function resolveSourcePath(path: string): string {
  const segments: string[] = [];
  for (const segment of path.replace(/\\/g, "/").split("/")) {
    if (segment === "." || segment === "") continue;
    if (segment !== "..") { segments.push(segment); continue; }
    if (segments.length === 0) throw new Error(`Outside the import folder: ${path}`);
    segments.pop();
  }
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) throw new Error(`Outside the import folder: ${path}`);
  return segments.join("/");
}

/** @returns the error `read` throws for a path that is not in the source. */
export function missingSourceFile(path: string, cause?: unknown): Error {
  return new Error(`Cannot read ${path}: file not found`, cause === undefined ? undefined : { cause });
}
