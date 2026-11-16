// What renaming a cite key reads and rewrites in VS Code: project sources and project notes through open editors first
// (a WorkspaceEdit left unsaved) and the disk otherwise, paper notes and Space notes through their stores.
import type { CiteKeyRenameIo, OpenSources } from '@labshelf/core';
import { openEditorSources } from '../writing/citations/backlinks.js';
import { createNoteSource, type NoteSourceDeps } from './noteSource.js';

export interface CiteKeyRenameIoDeps extends NoteSourceDeps {
  /** The open documents; the editors' by default. */
  open?: OpenSources;
}

/** @returns undefined while no library is open */
export function createCiteKeyRenameIo(deps: CiteKeyRenameIoDeps): CiteKeyRenameIo | undefined {
  const services = deps.services();
  const notes = createNoteSource(deps);
  if (!services || !notes) { return undefined; }
  const { projects, logger } = deps;
  const open = deps.open ?? openEditorSources;
  return {
    project: { fs: projects.fs, paths: projects.paths, logger },
    open,
    notes,
    paperNotes: services.paperNotesStore,
    spaceNotes: deps.spaces?.current()?.store.notes,
    async writeProjectFile(project, file, text) {
      const path = projects.paths.join(project.folder, ...file.split('/'));
      if (!await open.replace(path, text)) { await projects.fs.writeText(path, text); }
    },
  };
}
