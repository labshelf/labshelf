// Declares what a host supplies to the Spaces pages (the Library, its projects, sharing and the actions that leave the page) and runs the share actions on it.
import type { HostToSpaces, SpacePapersDownload, SpaceShareOutcome, SpaceShareView, SpacesToHost, SpaceTab } from "./spacesProtocol.js";
import type { LibraryPapers, SpaceProjectEntry } from "./spaceViews.js";
import type { ConversationPresence } from "../collab/index.js";
import type { ServeProjectChatOptions } from "../projectChat/serveProjectChat.js";
import type { Glossary } from "../glossary/entry.js";

/** What serves the Project chat of a shared project: the options of serveProjectChat without the channel, and what to release once it stops. */
export type SpaceProjectChat = Omit<ServeProjectChatOptions, "end"> & { dispose?(): void };

/** A member online in a shared Space, once per name: the conversation they have open (Space-relative path) and whether they type in it. */
export interface SpacePeer {
  name: string;
  colour: string;
  path: string | null;
  typing: boolean;
}

/** The implementation binds the host's library, project storage and logger. */
export interface SpacesHostPort {
  library(): LibraryPapers;
  onLibraryChange(listener: () => void): () => void;
  /** Every project the host knows, linked to a Space or not. */
  projects(): Promise<SpaceProjectEntry[]>;
  onProjectsChange(listener: () => void): () => void;
  openPaper(paperId: string): Promise<void>;
  /** Shows the paper in the Details surface. */
  selectPaper(paperId: string): Promise<void>;
  openProject(projectId: string): Promise<void>;
  openSpace(id: string, tab?: SpaceTab): Promise<void>;
  openCatalog(): Promise<void>;
  saveFile(name: string, text: string): Promise<void>;
  /** The first non-empty lines of the project's main file (`projectExcerpt`); absent where the host cannot read it, and Home shows the file name. */
  readProjectExcerpt?(projectId: string): Promise<string[] | undefined>;
  /** Shares the Space live, or reconnects a shared one, and resolves to its invite; the page's share dialog shows the outcome. Absent where the host cannot share, and the page keeps its planned notice. */
  shareSpace?(id: string, signal: AbortSignal): Promise<{ kind: "shared"; invite: string } | { kind: "noRelay" | "noKey" }>;
  /** Stops sharing on this device and keeps the Space's files; the page has confirmed it already. */
  leaveSpace?(id: string): Promise<void>;
  spaceShareState?(id: string): SpaceShareView;
  onSpaceShareChange?(listener: () => void): () => void;
  /** Publishes the conversation this user has open in the Space to its members; null when none. Absent where the host has no presence. */
  setSpacePresence?(spaceId: string, conversation: ConversationPresence | null): void;
  /** The other members online in the Space, without this user. */
  spacePeers?(spaceId: string): SpacePeer[];
  onSpacePeersChange?(listener: (spaceId: string) => void): () => void;
  /** Asks the user for a library folder, then fetches the papers from the peers; absent where the host cannot download. */
  downloadSpacePapers?(id: string, what: SpacePapersDownload): Promise<void>;
  /** The Project chat of a project by its id, over the project's own `.labshelf/chat.qmd`; undefined when the project is unknown or not shared. Absent where the host has no Project chat. */
  projectChat?(projectId: string): Promise<SpaceProjectChat | undefined>;
  /** The paper's glossary; null when it has none. Absent where the host cannot read paper glossaries, and the Space glossary suggests nothing from its papers. */
  paperGlossary?(paperId: string): Promise<Glossary | null>;
  /** The project's own glossary; null when the project is unknown or has none. Absent where the host cannot read project glossaries, and the Space glossary suggests nothing from its projects. */
  projectGlossary?(projectId: string): Promise<Glossary | null>;
}

export type ShareAction = Extract<SpacesToHost, { type: "leaveSpace" | "downloadSpacePapers" }>;

/** Runs the action on the host; rejects when the host lacks the method, so the server posts the error of the action. */
export function runShareAction(port: SpacesHostPort, message: ShareAction): Promise<void> {
  switch (message.type) {
    case "leaveSpace": return port.leaveSpace?.(message.id) ?? Promise.reject(new Error("Sharing is not available here."));
    case "downloadSpacePapers": return port.downloadSpacePapers?.(message.id, message.what) ?? Promise.reject(new Error("Downloading papers is not available here."));
  }
}

/** What the Space view says about sharing and downloading: what the host can do, and the share's state when it can share. */
export function shareFields(port: SpacesHostPort, id: string): Pick<Extract<HostToSpaces, { type: "space" }>, "canShare" | "canDownload" | "share"> {
  return {
    ...(port.shareSpace ? { canShare: true } : {}),
    ...(port.downloadSpacePapers ? { canDownload: true } : {}),
    ...(port.spaceShareState ? { share: port.spaceShareState(id) } : {}),
  };
}

/** Runs the page's shareSpace requests, each answered once with its outcome; a cancel aborts the one it names; a failure the person did not cancel is logged. */
export function createSpaceShareRuns(port: SpacesHostPort, post: (reply: HostToSpaces) => void, logFailure: (id: string, error: unknown) => void) {
  const running = new Map<string, AbortController>();
  return {
    receive(message: Extract<SpacesToHost, { type: "shareSpace" | "cancelShareSpace" }>): void {
      if (message.type === "cancelShareSpace") { running.get(message.requestId)?.abort(); return; }
      const { id, requestId } = message;
      const answer = (result: SpaceShareOutcome): void => post({ type: "spaceShareResult", requestId, result });
      if (!port.shareSpace) { answer({ kind: "failed", message: "Sharing is not available here." }); return; }
      const controller = new AbortController();
      running.set(requestId, controller);
      port.shareSpace(id, controller.signal).then(answer, (error: unknown) => {
        if (!controller.signal.aborted) { logFailure(id, error); }
        answer({ kind: "failed", message: error instanceof Error ? error.message : String(error) });
      }).finally(() => running.delete(requestId));
    },
    stop(): void {
      for (const controller of running.values()) { controller.abort(); }
      running.clear();
    },
  };
}
