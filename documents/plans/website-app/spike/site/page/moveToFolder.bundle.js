// packages/core/src/encoding/bytes.ts
function sameBytes(a, b) {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

// packages/core/src/errors/errors.ts
function formatError(error) {
  return error instanceof Error ? error.message : String(error);
}

// packages/core/src/path/pathOps.ts
function join(...parts) {
  const joined = parts.filter((part) => part !== "").join("/").replace(/\/{2,}/g, "/");
  return joined.length > 1 ? joined.replace(/\/$/, "") : joined;
}
function dirname(target) {
  const trimmed = target.length > 1 ? target.replace(/\/$/, "") : target;
  const slash = trimmed.lastIndexOf("/");
  if (slash < 0) {
    return ".";
  }
  return slash === 0 ? "/" : trimmed.slice(0, slash);
}
function basename(target, ext) {
  const name = target.replace(/\/$/, "").slice(target.replace(/\/$/, "").lastIndexOf("/") + 1);
  return ext && name !== ext && name.endsWith(ext) ? name.slice(0, -ext.length) : name;
}
function extname(target) {
  const name = basename(target);
  const dot = name.lastIndexOf(".");
  return dot <= 0 || name === ".." ? "" : name.slice(dot);
}
function isAbsolute(target) {
  return target.startsWith("/");
}
function segmentsOf(target) {
  const out = [];
  for (const segment of target.split("/")) {
    if (segment === "" || segment === ".") {
      continue;
    }
    if (segment !== "..") {
      out.push(segment);
      continue;
    }
    if (out.length > 0 && out[out.length - 1] !== "..") {
      out.pop();
    } else if (!isAbsolute(target)) {
      out.push("..");
    }
  }
  return out;
}
function resolve(...parts) {
  let joined = "";
  for (const part of parts) {
    if (part === "") {
      continue;
    }
    joined = isAbsolute(part) || joined === "" ? part : `${joined}/${part}`;
  }
  const segments = segmentsOf(joined).join("/");
  return isAbsolute(joined) ? `/${segments}` : segments || ".";
}
function relative(from, to) {
  const fromSegments = segmentsOf(resolve(from));
  const toSegments = segmentsOf(resolve(to));
  let common = 0;
  while (common < fromSegments.length && common < toSegments.length && fromSegments[common] === toSegments[common]) {
    common += 1;
  }
  return [...fromSegments.slice(common).map(() => ".."), ...toSegments.slice(common)].join("/");
}
var posixPathOps = { sep: "/", join, dirname, basename, extname, isAbsolute, resolve, relative };

// packages/core/src/library/layout.ts
var PAPERS_DIR = "papers";
var RESEARCH_DIR = ".research";
var METADATA_FILE = "metadata.yaml";

// packages/core/src/library/moveToFolder.ts
var MODULE = "library.move";
async function copyVerified(from, to, files, written) {
  const copied = /* @__PURE__ */ new Map();
  for (const file of files) {
    const bytes = await from.readFile(file);
    await to.ensureDir(posixPathOps.dirname(file));
    await to.writeFile(file, bytes);
    written.push(file);
    copied.set(file, bytes);
  }
  for (const [file, bytes] of copied) {
    const back = await to.readFile(file);
    if (!sameBytes(bytes, back)) {
      throw new Error(`The copy of ${file} reads back different (${back.length} bytes, expected ${bytes.length})`);
    }
  }
}
async function removeCopies(to, dirs, logger) {
  for (const dir of dirs) {
    await to.trash(dir).catch((error) => logger.error(MODULE, error, { op: "removeCopy", dir }));
  }
}
async function copyIfMissing(from, to, file) {
  if (posixPathOps.basename(file) === ".keep") {
    const dir = posixPathOps.dirname(file);
    if (!await to.exists(dir)) await to.mkdir(dir);
    return;
  }
  if (await to.exists(file)) return;
  await to.ensureDir(posixPathOps.dirname(file));
  await to.writeFile(file, await from.readFile(file));
}
async function hasCopy(from, to, file) {
  if (posixPathOps.basename(file) === ".keep") return to.exists(posixPathOps.dirname(file));
  if (!(await to.stat(file))?.isFile) return false;
  return sameBytes(await from.readFile(file), await to.readFile(file));
}
async function listFiles(fs, dir) {
  const files = [];
  for (const name of await fs.listDir(dir)) {
    const path = posixPathOps.join(dir, name);
    const stat = await fs.stat(path);
    if (stat?.isFile) files.push(path);
    else if (stat?.isDirectory) files.push(...await listFiles(fs, path));
  }
  return files.sort();
}
var sidecarDir = (id) => `${RESEARCH_DIR}/${PAPERS_DIR}/${id}`;
function paperDirs(files) {
  const dirs = files.filter((path) => path.startsWith(`${PAPERS_DIR}/`) && posixPathOps.basename(path) === METADATA_FILE).map((path) => posixPathOps.dirname(path)).sort();
  return dirs.filter((dir) => !dirs.some((outer) => dir.startsWith(`${outer}/`)));
}
function groupByPaper(files) {
  const papers = paperDirs(files).map((dir) => {
    const id = posixPathOps.basename(dir);
    const roots = [`${dir}/`, `${sidecarDir(id)}/`];
    return { id, dir, files: files.filter((path) => roots.some((root) => path.startsWith(root))) };
  });
  const claimed = new Set(papers.flatMap((paper) => paper.files));
  const others = files.filter((path) => !claimed.has(path) && !path.startsWith(`${RESEARCH_DIR}/`));
  return { papers, others };
}
async function paperIdsIn(fs) {
  const papers = paperDirs(await listFiles(fs, PAPERS_DIR)).map((dir) => posixPathOps.basename(dir));
  return /* @__PURE__ */ new Set([...papers, ...await fs.listDir(`${RESEARCH_DIR}/${PAPERS_DIR}`)]);
}
var MoveToFolderError = class extends Error {
  constructor(paperId, moved, skipped, cause) {
    super(`Moving paper ${paperId} to the folder failed: ${formatError(cause)}`, { cause });
    this.paperId = paperId;
    this.moved = moved;
    this.skipped = skipped;
    this.name = "MoveToFolderError";
  }
};
async function clearPaper({ from, logger }, paper) {
  for (const file of paper.files) {
    await from.deleteFile(file).catch((error) => {
      void logger.error(MODULE, error, { op: "clearPaper", paperId: paper.id, file, note: "the folder holds a verified copy" });
      throw error;
    });
  }
}
async function movePaper(deps, paper) {
  const written = [];
  try {
    await copyVerified(deps.from, deps.to, paper.files, written);
  } catch (error) {
    void deps.logger.error(MODULE, error, { op: "copyPaper", paperId: paper.id, folder: paper.dir, copied: written.length, files: paper.files.length });
    await removeCopies(deps.to, [paper.dir, sidecarDir(paper.id)], deps.logger);
    throw error;
  }
  await clearPaper(deps, paper);
}
async function holdsEvery(deps, files) {
  for (const file of files) if (!await hasCopy(deps.from, deps.to, file)) return false;
  return true;
}
async function placePaper(deps, paper, taken) {
  if (!taken.has(paper.id) && !await deps.to.exists(paper.dir)) {
    await movePaper(deps, paper);
    return "moved";
  }
  if (await holdsEvery(deps, paper.files)) {
    void deps.logger.log("INFO", MODULE, "Paper cleared from browser storage: the folder already holds the same files", { paperId: paper.id });
    await clearPaper(deps, paper);
    return "moved";
  }
  void deps.logger.log("WARN", MODULE, "Paper kept in browser storage: the folder already holds it", { paperId: paper.id, folder: paper.dir });
  return "skipped";
}
async function clearOthers(deps, files) {
  for (const file of files) {
    if (!await hasCopy(deps.from, deps.to, file)) {
      void deps.logger.log("WARN", MODULE, "File kept in browser storage: the folder holds a different copy", { file });
      continue;
    }
    await deps.from.deleteFile(file).catch((error) => deps.logger.error(MODULE, error, { op: "clearOther", file }));
  }
}
async function moveToFolder(deps) {
  const { from, to, logger } = deps;
  const source = groupByPaper(await listFiles(from, ""));
  for (const file of source.others) await copyIfMissing(from, to, file);
  const taken = await paperIdsIn(to);
  const result = { moved: [], skipped: [] };
  for (const paper of source.papers) {
    try {
      result[await placePaper(deps, paper, taken)].push(paper.id);
    } catch (error) {
      throw new MoveToFolderError(paper.id, result.moved, result.skipped, error);
    }
  }
  await clearOthers(deps, source.others);
  void logger.log("INFO", MODULE, "Browser library moved to the folder", { moved: result.moved.length, skipped: result.skipped });
  return result;
}
async function countPapers(fs) {
  return groupByPaper(await listFiles(fs, "")).papers.length;
}
export {
  MoveToFolderError,
  countPapers,
  moveToFolder
};
