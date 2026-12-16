// The pure side of compiling Typst in the page: the compiler's file access over the project and its packages, and the packages a source imports.

/** The compiler path of the project root; input paths are relative to it. */
const TYPST_ROOT = "/project";

/** @returns the compiler's root and main paths for a project-relative main file. */
export function deriveTypstTarget(main: string): { root: string; main: string } {
  return { root: TYPST_ROOT, main: `${TYPST_ROOT}/${main}` };
}

/** Where packages sit for the compiler: `/packages/<name>:<version>/`. */
const PACKAGES_ROOT = "/packages";

/** The compiler path of a package's folder. */
export function toPackageRoot({ name, version }: Pick<PackageSpec, "name" | "version">): string {
  return `${PACKAGES_ROOT}/${name}:${version}`;
}

/** The inputs of the compile running now; replaced before each compile. */
export interface TypstInputs { files: ReadonlyMap<string, Uint8Array>; generation: number }

/** The files of a package by path inside it, or undefined when it is not loaded. */
type PackageFiles = (spec: { namespace: string; name: string; version: string }) => ReadonlyMap<string, Uint8Array> | undefined;

const relativeOf = (path: string): string | undefined =>
  path.startsWith(`${TYPST_ROOT}/`) ? path.slice(TYPST_ROOT.length + 1) : undefined;

/** @returns the project path of a compiler path, or the compiler path itself when it is outside the project. */
export function toProjectPath(compilerPath: string): string {
  return relativeOf(compilerPath) ?? compilerPath.replace(/^\/+/, "");
}

/** Core's TypstFileAccess, which typst.ts passes on; spelled out so the Jest build needs no `@labshelf/core/typst` mapping. */
export interface InputFileAccess {
  getMTime(path: string): Date | undefined;
  isFile(path: string): boolean | undefined;
  getRealPath(path: string): string;
  readAll(path: string): Uint8Array | undefined;
}

const holdsFolder = (files: ReadonlyMap<string, Uint8Array>, folder: string): boolean => {
  if (folder === "") { return true; }
  for (const path of files.keys()) { if (path.startsWith(`${folder}/`)) { return true; } }
  return false;
};

/**
 * @returns synchronous file access over whatever `current()` holds and the loaded packages. Every project file's modification time is the compile's
 * generation, so a reused compiler reads each file again on every compile; a package file never changes.
 */
export function createInputFileAccess(current: () => TypstInputs, packageFiles: PackageFiles = () => undefined): InputFileAccess {
  /** The file map a compiler path falls in, its path there and its modification time. */
  const locate = (path: string): { files: ReadonlyMap<string, Uint8Array>; path: string; time: number } | undefined => {
    const clean = path.replace(/\/+$/, "");
    if (clean === TYPST_ROOT || clean.startsWith(`${TYPST_ROOT}/`)) {
      return { files: current().files, path: clean.slice(TYPST_ROOT.length + 1), time: current().generation * 1000 };
    }
    const [, name, version, rest = ""] = /^\/packages\/([^/:]+):([^/]+)(?:\/(.*))?$/.exec(clean) ?? [];
    const files = name && version ? packageFiles({ namespace: "preview", name, version }) : undefined;
    return files && { files, path: rest, time: 0 };
  };
  const isFile = (path: string): boolean | undefined => {
    const at = locate(path);
    if (!at) { return undefined; }
    return at.files.has(at.path) ? true : holdsFolder(at.files, at.path) ? false : undefined;
  };
  return {
    getMTime: (path) => isFile(path) === undefined ? undefined : new Date(locate(path)!.time),
    isFile,
    getRealPath: (path) => path,
    readAll: (path) => { const at = locate(path); return at?.files.get(at.path); },
  };
}

/** A package a source names, at its 1-based line. */
export interface PackageSpec { namespace: string; name: string; version: string; line: number }

const PACKAGE_SPEC = /"@([a-z0-9_-]+)\/([a-z0-9_-]+):([0-9]+\.[0-9]+\.[0-9]+)"/gi;

/** @returns each `"@namespace/name:version"` a Typst source names outside line comments. */
export function findPackageSpecs(source: Uint8Array): PackageSpec[] {
  return new TextDecoder().decode(source).split("\n").flatMap((text, index) => /^\s*\/\//.test(text) ? []
    : [...text.matchAll(PACKAGE_SPEC)].map(([, namespace, name, version]) => ({ namespace: namespace!, name: name!, version: version!, line: index + 1 })));
}
