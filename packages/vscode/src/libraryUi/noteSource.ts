// What the Used in section reads to find the notes that link to a paper: the consult window's IO over the paper and project notes, plus the Space notes.
import type { ILogger, NoteSource, SpaceNotesStore } from '@labshelf/core';
import type { ActiveServices } from '../command/index.js';
import { createVscodeConsultIo } from '../consult/consultIo.js';
import type { WritingProjects } from '../writing/projects/index.js';
import type { ListSpaces } from './listPanel.js';

export interface NoteSourceDeps {
  /** The open library's services; undefined while none is open. */
  services(): Pick<ActiveServices, 'paperService' | 'paperNotesStore'> | undefined;
  projects: Pick<WritingProjects, 'list' | 'paths' | 'data' | 'fs'>;
  spaces?: ListSpaces | undefined;
  logger: ILogger;
}

const NO_SPACE_NOTES: Pick<SpaceNotesStore, 'list' | 'read'> = { list: async () => [], read: async () => [] };

/** @returns undefined while no library is open */
export function createNoteSource(deps: NoteSourceDeps): NoteSource | undefined {
  const services = deps.services();
  if (!services) { return undefined; }
  const { projects } = deps;
  const io = createVscodeConsultIo({
    library: { listPapers: () => services.paperService.listPapers() },
    projects,
    paperNotes: services.paperNotesStore,
  });
  const store = deps.spaces?.current()?.store;
  return {
    papers: () => io.listPapers(),
    paperIdsWithNotes: () => io.paperIdsWithNotes(),
    paperNotesText: (paperId) => io.paperNotesText(paperId),
    projects: () => io.projects(),
    projectNotes: async (project) => await io.projectNotes?.(project) ?? [],
    readProjectFile: (project, file) => projects.fs.readText(projects.paths.join(project.folder, ...file.split('/'))),
    spaces: () => store?.list() ?? [],
    spaceNotes: store?.notes ?? NO_SPACE_NOTES,
    warn: (message) => { void deps.logger.log('WARN', 'writing/noteIndex', message); },
  };
}
