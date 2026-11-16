// What renaming a cite key reads and rewrites on the browser page: project sources, project notes and labshelf.yaml through
// the library folder, Space notes through their store. Like the reader's cite, it does not coordinate with an open source tab.
import { posixPathOps, type CiteKeyRenameIo, type ILogger, type LibraryFileSystem, type NoteSource, type OpenSources, type SpaceNotesStore } from "@labshelf/core";

export interface BrowserCiteKeyRenameDeps {
  fs: LibraryFileSystem;
  logger: ILogger;
  /** The notes the Used in section reads; its `spaceNotes` is `spaceNotes`. */
  notes: NoteSource;
  spaceNotes: Pick<SpaceNotesStore, "list" | "read" | "editItem">;
}

const NO_OPEN_SOURCES: OpenSources = { text: () => undefined, replace: async () => false };

/** Everything but the paper notes, which the library host adds from its own store. */
export function createBrowserCiteKeyRenameIo({ fs, logger, notes, spaceNotes }: BrowserCiteKeyRenameDeps): Omit<CiteKeyRenameIo, "paperNotes"> {
  return {
    project: { fs, paths: posixPathOps, logger },
    open: NO_OPEN_SOURCES,
    notes,
    spaceNotes,
    writeProjectFile: (project, file, text) => fs.writeText(posixPathOps.join(project.folder, file), text),
  };
}
