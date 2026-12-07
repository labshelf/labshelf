// Shows the trial banner while the library is the site's trial store and runs its move into a picked or Helper folder; after a move that
// left papers behind (the folder already had their ids), offers to move those into the folder.
import { countPapers, formatError, moveToFolder, type ILogger, type LibraryFileSystem, type MoveResult } from "@labshelf/core";
import { renderElement, showToast } from "@labshelf/core/dom";
import { readSiteHelper } from "../../helper/client";
import { attachPickedDir, readFolderFileSystem, readLibraryLocation, readLibraryLocations, refreshFromFiles } from "../libraryFileSystem";
import { DirFileSystem, sendPickedDirChange, writePickedDir } from "../pickedDir";
import { connectSiteHelper } from "./banner";
import { askLibraryDirectory } from "./location";
import { createBannerShell, setButton } from "./shell";
import { TrialLimit } from "../trialFileSystem";
import { readMoveDestination, renderTrialBanner, type MoveDestination, type TrialBanner } from "./trialBanner";

const MODULE = "browser.storage.move";

export interface TrialMoveDeps {
  trial: LibraryFileSystem;
  destination: LibraryFileSystem;
  /** Makes the destination the library location; runs only once every file is verified there. */
  switchLocation(): Promise<void>;
  logger: ILogger;
}

/** The trial store with its deletes held back, so core's move copies and verifies everything before any trial file goes. */
function deferDeletes(trial: LibraryFileSystem, held: string[]): LibraryFileSystem {
  return new Proxy(trial, {
    get(target, key) {
      if (key === "deleteFile") return (path: string) => { held.push(path); return Promise.resolve(); };
      const value: unknown = Reflect.get(target, key);
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/**
 * Copies the trial library into `destination` with core's move, checks each copied file's size there, switches the location and only
 * then deletes the copied files from the trial store, whose deletes remove the folders they empty.
 * INVARIANT: a failure before the switch deletes nothing from the trial store.
 */
export async function moveTrialLibrary(deps: TrialMoveDeps): Promise<MoveResult> {
  const { trial, destination, logger } = deps;
  const held: string[] = [];
  const result = await moveToFolder({ from: deferDeletes(trial, held), to: destination, logger });
  for (const file of held) {
    const [from, to] = await Promise.all([trial.stat(file), destination.stat(file)]);
    if (!to?.isFile || to.size !== from?.size) {
      throw new Error(`The copy of ${file} in the folder has ${to?.isFile ? `${to.size} bytes, expected ${from?.size}` : "gone missing"}; the trial library stays as it is`);
    }
  }
  await deps.switchLocation();
  for (const file of held) {
    await trial.deleteFile(file).catch((error: unknown) => logger.error(MODULE, error, { op: "clearTrial", file, note: "the folder holds a verified copy" }));
  }
  return result;
}

/** Asks for the destination (the folder picker, or the Helper's folder dialog) and moves the trial library there; undefined when cancelled. */
async function moveTrialTo(destination: MoveDestination, logger: ILogger): Promise<MoveResult | undefined> {
  const trial = readLibraryLocations().browserFileSystem;
  if (destination === "folder") {
    const handle = await askLibraryDirectory();
    if (!handle) return undefined;
    return moveTrialLibrary({
      trial, destination: new DirFileSystem(() => Promise.resolve(handle)), logger,
      switchLocation: async () => { await writePickedDir(handle); sendPickedDirChange(); await attachPickedDir(); },
    });
  }
  const site = readSiteHelper();
  await connectSiteHelper(site);
  const folder = await site.addFolder();
  if (!folder) return undefined;
  try {
    return await moveTrialLibrary({ trial, destination: site.folderFileSystem(folder.id), logger, switchLocation: async () => { await attachPickedDir(); } });
  } catch (err) {
    // The Helper remembers the folder as soon as it is added; a failed move keeps the trial as the location.
    await site.forgetFolder();
    throw err;
  }
}

export interface MoveOfferOptions {
  logger: ILogger;
  /** Runs after every move attempt, once the paper records are rebuilt, so the page can reload its snapshots. */
  onMoved(): void | Promise<void>;
}

export interface MoveOffer {
  /** Looks again at where the library lives and how many papers the trial store still holds. */
  refresh(): Promise<void>;
  /** Names a trial limit in the trial banner, beside the Move action; true when `error` is a TrialLimit and the banner is shown. */
  showLimit(error: unknown): boolean;
}

const papers = (n: number): string => `${n} ${n === 1 ? "paper" : "papers"}`;

export function mountMoveOffer(host: HTMLElement, options: MoveOfferOptions): MoveOffer {
  let trialBanner: TrialBanner | undefined;
  const runMove = async (step: () => Promise<MoveResult | undefined>, setBusy: (busy: boolean) => void): Promise<readonly string[]> => {
    setBusy(true);
    let skipped: readonly string[] = [];
    try {
      const result = await step();
      if (!result) { setBusy(false); return skipped; }
      skipped = result.skipped;
      if (!skipped.length) showToast(`Moved ${papers(result.moved.length)} to the folder.`, "ok");
      await refreshFromFiles(options.logger);
    } catch (err) {
      await options.logger.error("library.libraryLocation", err);
      showToast(formatError(err), "error");
    }
    try {
      await options.onMoved();
    } catch (err) {
      await options.logger.error("library.libraryLocation", err);
    }
    setBusy(false);
    return skipped;
  };
  const showTrial = (): void => {
    const destination = readMoveDestination();
    const banner = renderTrialBanner({
      destination,
      onMove: () => void runMove(() => moveTrialTo(destination, options.logger), (busy) => banner.setBusy(busy)).then((skipped) => refresh(skipped)),
    });
    trialBanner = banner;
    host.replaceChildren(banner.root);
  };
  const showLeftover = (root: string, count: number, skipped: readonly string[]): void => {
    const { root: banner, text } = createBannerShell("neutral", "upload");
    const move = renderElement("button", { class: "ls-btn ls-btn-primary", type: "button" });
    const label = `Move ${papers(count)} to ${root}`;
    setButton(move, "upload", label, false);
    move.addEventListener("click", () => void runMove(
      () => moveTrialLibrary({ trial: readLibraryLocations().browserFileSystem, destination: readFolderFileSystem(), logger: options.logger, switchLocation: async () => undefined }),
      (busy) => setButton(move, "upload", busy ? "Moving papers…" : label, busy),
    ).then((left) => refresh(left)));
    text.append(`${papers(count)} ${count === 1 ? "is" : "are"} still in this browser.`);
    if (skipped.length) {
      text.append(renderElement("div", { class: "lsrc-reason", text:
        `${papers(skipped.length)} ${skipped.length === 1 ? "stays" : "stay"} in this browser because the folder already has a paper with the same id: ${skipped.join(", ")}.` }));
    }
    text.append(renderElement("div", { class: "lsrc-actions" }, move));
    host.replaceChildren(banner);
  };
  const refresh = async (skipped: readonly string[] = []): Promise<void> => {
    trialBanner = undefined;
    try {
      const source = await readLibraryLocation();
      if (source.kind === "trial") return showTrial();
      const count = source.kind === "folder" ? await countPapers(readLibraryLocations().browserFileSystem) : 0;
      if (source.kind !== "folder" || count === 0) host.replaceChildren();
      else showLeftover(source.name, count, skipped);
    } catch (err) {
      host.replaceChildren();
      await options.logger.error("library.libraryLocation", err);
    }
  };
  const showLimit = (error: unknown): boolean => {
    if (!trialBanner || !(error instanceof TrialLimit)) return false;
    trialBanner.showLimit(error);
    return true;
  };
  return { refresh: () => refresh(), showLimit };
}
