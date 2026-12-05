// Reads the glossaries a Space inherits from (its papers, then its linked projects) through the host's optional ports and composes what its Glossary tab shows.
import type { Glossary, GlossaryTerm } from "../glossary/entry.js";
import { composeGlossaryView, type GlossaryView, type InheritedSource } from "../glossary/inherit/compose.js";
import type { Space } from "./space.js";

/** How the view reads the inherited glossaries; an absent port means no sources of that kind (older hosts). */
export interface SpaceGlossaryReads {
  paperGlossary?(paperId: string): Promise<Glossary | null>;
  projectGlossary?(projectId: string): Promise<Glossary | null>;
  paperLabel(paperId: string): string;
  projectLabel(projectId: string): string;
}

/** The glossary, or null when it is missing or cannot be read. */
async function readOrNull(read: () => Promise<Glossary | null>): Promise<Glossary | null> {
  try { return await read(); } catch { return null; }
}

/** The Space's sources in order: each paper (its whole glossary), then each linked project (its own non-hidden entries); a missing or unreadable one is left out. */
async function spaceGlossarySources(space: Space, read: SpaceGlossaryReads): Promise<InheritedSource[]> {
  const { paperGlossary, projectGlossary } = read;
  const papers = paperGlossary === undefined ? [] : space.papers.map(async ({ id }): Promise<InheritedSource | null> => {
    const glossary = await readOrNull(() => paperGlossary.call(read, id));
    return glossary === null ? null : { kind: "paper", id, label: read.paperLabel(id), entries: glossary.terms };
  });
  const projects = projectGlossary === undefined ? [] : space.projects.map(async (id): Promise<InheritedSource | null> => {
    const glossary = await readOrNull(() => projectGlossary.call(read, id));
    return glossary === null ? null : { kind: "project", id, label: read.projectLabel(id), entries: glossary.terms.filter((entry) => entry.hidden !== true) };
  });
  const sources = await Promise.all([...papers, ...projects]);
  return sources.filter((source): source is InheritedSource => source !== null);
}

/** The entry `termId` of the Space's source `sourceId`, or undefined when no source of the Space offers it. */
export async function findSpaceSourceEntry(space: Space, read: SpaceGlossaryReads, sourceId: string, termId: string): Promise<GlossaryTerm | undefined> {
  const sources = await spaceGlossarySources(space, read);
  return sources.find((source) => source.id === sourceId)?.entries.find((entry) => entry.id === termId);
}

export async function spaceGlossaryView(space: Space, glossary: Glossary, read: SpaceGlossaryReads): Promise<GlossaryView> {
  return composeGlossaryView(glossary, await spaceGlossarySources(space, read));
}
