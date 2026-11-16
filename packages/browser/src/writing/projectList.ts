// Lists the library's writing projects as sidebar rows for the sidebar.
import {
  PaperSidecarStore, createBrokenProjectItem, buildReadingList, derivePapersByCiteKey, createReadyProjectItem,
  type ILogger, type LibraryFileSystem, type ProjectEntry, type ReadingList, type ReadyEntry, type SidebarProjectItem,
} from "@labshelf/core";
import { createSidecarPort, listCachedPaperRecords, type BrowserProjects } from "../storage";

const MODULE = "writing.projectList";

/** A sidebar row plus what the browser needs to open it. */
export interface BrowserProjectRow extends SidebarProjectItem {
  /** The id of the project to open; absent on a broken project. */
  projectId?: string;
}

export interface ProjectsSource {
  /** Logs and rethrows a failure to list. */
  rows(): Promise<BrowserProjectRow[]>;
  /** The entry of the project with this id; undefined when none matches or the listing failed (logged). */
  entryOf(projectId: string): Promise<ProjectEntry | undefined>;
}

export interface ProjectsSourceDeps {
  projects: Pick<BrowserProjects, "listBrowserProjects">;
  fileSystem: LibraryFileSystem;
  logger: ILogger;
}

const NO_READING: ReadingList = { entries: [], neverOpened: 0 };

/** INVARIANT: the browser keeps no backlink index, so only the papers a project lists count, never the ones it merely cites. */
async function readingListOf({ fileSystem, logger }: ProjectsSourceDeps, entry: ReadyEntry): Promise<ReadingList> {
  try {
    const store = new PaperSidecarStore(createSidecarPort(fileSystem), { logger });
    return await buildReadingList({
      project: entry.settings.id,
      backlinks: new Map(),
      listed: entry.settings.papers ?? [],
      papersByKey: derivePapersByCiteKey(await listCachedPaperRecords()),
      isOpened: async (paperId) => (await store.getReadingState(paperId)) !== null,
    });
  } catch (error) {
    await logger.error(MODULE, error, { action: "readingList", project: entry.settings.id });
    return NO_READING;
  }
}

/** The browser runs no checklist or build, so a row carries no open-item count and no last-build line. */
async function readyRow(deps: ProjectsSourceDeps, entry: ReadyEntry): Promise<BrowserProjectRow> {
  return { ...createReadyProjectItem(entry, undefined, undefined, await readingListOf(deps, entry)), projectId: entry.settings.id };
}

export function createProjectsSource(deps: ProjectsSourceDeps): ProjectsSource {
  const { projects, logger } = deps;
  return {
    async rows() {
      try {
        const entries = await projects.listBrowserProjects();
        return await Promise.all(entries.map((entry) => (entry.kind === "broken" ? createBrokenProjectItem(entry) : readyRow(deps, entry))));
      } catch (error) {
        await logger.error(MODULE, error, { action: "listProjects" });
        throw error;
      }
    },
    async entryOf(projectId) {
      try {
        return (await projects.listBrowserProjects()).find((entry) => entry.kind === "ready" && entry.settings.id === projectId);
      } catch (error) {
        await logger.error(MODULE, error, { action: "entryOf", project: projectId });
        return undefined;
      }
    },
  };
}
