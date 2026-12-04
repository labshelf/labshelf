// Defines the presence a collaborator shares (name, colour, file, selection and relay), checks one received from a peer,
// and shares the local user's with the peers of a session while tracking theirs, never persisting any of it.
import * as Y from "yjs";
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import type { ILogger } from "../ports/index.js";
import type { DerivedShareKey } from "../shareKey/index.js";
import type { ShareSession } from "./docSync.js";
import { CHANNEL_KIND, type Channel, type PeerId } from "./channel.js";
import { PROJECT_CHAT_PATH } from "./sharedFiles.js";

/** The relay a peer uses and the relays it holds down, by URL, until an epoch time in milliseconds. */
export interface RelayReport {
  relay: string | null;
  relaysDown: Record<string, number>;
}

/** The conversation a member has open, by its path (`discussions/<name>.qmd` in a Space share, `.labshelf/chat.qmd` in a project
 *  share), and whether they are typing in it. */
export interface ConversationPresence {
  path: string;
  typing: boolean;
}

/** `anchor` and `head` are base64 Yjs relative positions, opaque here; null when nothing is selected. */
export interface PresenceState extends Partial<RelayReport> {
  name: string;
  colour: string;
  file: string | null;
  anchor: string | null;
  head: string | null;
  /** Absent from older peers; null when no conversation is open. */
  conversation?: ConversationPresence | null;
  /** A random id the user's app keeps for all its windows, so one person in two windows counts once; absent from older peers. */
  user?: string;
}

const isTextOrNull = (value: unknown): value is string | null => value === null || typeof value === "string";

const isDownMap = (value: unknown): value is Record<string, number> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.values(value).every((until) => typeof until === "number" && Number.isFinite(until));

const CONVERSATION_KEYS = ["path", "typing"];

const isConversationPath = (path: unknown): boolean =>
  typeof path === "string" && (path === PROJECT_CHAT_PATH || (path.startsWith("discussions/") && path.endsWith(".qmd")));

/** Exactly `{path, typing}`, with a path under `discussions/` ending `.qmd` or the project chat path. */
function isConversation(value: unknown): value is ConversationPresence {
  if (typeof value !== "object" || value === null || Array.isArray(value)) { return false; }
  const entry = value as Record<string, unknown>;
  const keys = Object.keys(entry);
  return keys.length === CONVERSATION_KEYS.length && keys.every((key) => CONVERSATION_KEYS.includes(key))
    && isConversationPath(entry.path)
    && typeof entry.typing === "boolean";
}

/** A peer's state is untrusted input: anything that is not exactly this shape is not shown. */
export function isPeerPresence(value: unknown): value is PresenceState {
  if (typeof value !== "object" || value === null) { return false; }
  const state = value as Record<string, unknown>;
  return typeof state.name === "string" && typeof state.colour === "string"
    && isTextOrNull(state.file) && isTextOrNull(state.anchor) && isTextOrNull(state.head)
    && (state.relay === undefined || isTextOrNull(state.relay))
    && (state.relaysDown === undefined || isDownMap(state.relaysDown))
    && (state.conversation === undefined || state.conversation === null || isConversation(state.conversation))
    && (state.user === undefined || typeof state.user === "string");
}

/** The other people in the share, one state each: windows with the same `user` count once, and those of `self` (this user's other windows) not at all. */
export function listOtherPeople(presence: Pick<PresenceStore, "remote">, self: string | undefined): PresenceState[] {
  const people = new Map<string, PresenceState>();
  presence.remote().forEach((state, clientId) => {
    if (self !== undefined && state.user === self) { return; }
    const key = state.user === undefined ? `client:${clientId}` : `user:${state.user}`;
    // The window that has a file open says more about where the person is.
    if (!people.has(key) || (people.get(key)!.file === null && state.file !== null)) { people.set(key, state); }
  });
  return [...people.values()];
}

const LOG_MODULE = "collab.awareness";
// The leading slash cannot start a relative path, so it never names a file doc.
const AWARENESS_DOC_KEY = "/awareness";
const LOCAL_ORIGIN = "local";

export interface PresenceOptions {
  awarenessKey: DerivedShareKey;
  logger: ILogger;
}

/** The part of a share session presence travels over; a bare secure mesh has it too. */
export type PresenceConnection = Pick<ShareSession, "channel" | "onPeer">;

export interface PresenceStore {
  /** The y-protocols awareness an editor cursor extension binds to; its remote states are unchecked, unlike `remote()`. */
  readonly awareness: Awareness;
  setLocal(state: PresenceState): void;
  /** Publishes the relay this user is on with every later presence; it waits for a presence when none is set yet. */
  setRelay(report: RelayReport): void;
  /** Publishes the open conversation with every later presence, like `setRelay`; null clears it. */
  setConversation(conversation: ConversationPresence | null): void;
  /** The presence of the other peers, by awareness client id, without any state that has the wrong shape. */
  remote(): Map<number, PresenceState>;
  /** True when no peer on this client's relay has a lower awareness id; peers drop out when they leave. */
  isLowestId(): boolean;
  /** True when this peer reports another relay than this client's: a watcher bridging presence, which holds no doc or blob. */
  reportsOtherRelay(peer: PeerId): boolean;
  /** Tells the peers this user left, then stops. */
  close(): Promise<void>;
}

interface FromPeer { peer: PeerId }
const isFromPeer = (origin: unknown): origin is FromPeer => typeof origin === "object" && origin !== null && "peer" in origin;

interface AwarenessChange { added: number[]; updated: number[]; removed: number[] }

function rememberReported(reported: Map<PeerId, Set<number>>, peer: PeerId, { added, updated, removed }: AwarenessChange): void {
  const ids = reported.get(peer) ?? new Set<number>();
  [...added, ...updated].forEach((id) => ids.add(id));
  removed.forEach((id) => ids.delete(id));
  reported.set(peer, ids);
}

function forgetPeer(awareness: Awareness, reported: Map<PeerId, Set<number>>, peer: PeerId): void {
  const ids = [...(reported.get(peer) ?? [])].filter((id) => id !== awareness.clientID && awareness.states.has(id));
  reported.delete(peer);
  removeAwarenessStates(awareness, ids, "peer-left");
  // TRAP: removing a state bumps its stored clock past the peer's own, so the peer's state would be dropped as stale when it returns.
  ids.forEach((id) => awareness.meta.delete(id));
}

function wellFormedRemote(awareness: Awareness): Map<number, PresenceState> {
  const states = new Map<number, PresenceState>();
  awareness.getStates().forEach((state, id) => { if (id !== awareness.clientID && isPeerPresence(state)) { states.set(id, state); } });
  return states;
}

/** A peer that reports another relay is a watcher bridging presence from there, not a member of this relay's group. */
function onOtherRelay(state: unknown, relay: RelayReport | undefined): boolean {
  const theirs = (state as { relay?: unknown } | null)?.relay;
  return typeof theirs === "string" && typeof relay?.relay === "string" && theirs !== relay.relay;
}

function openChannel(session: PresenceConnection, options: PresenceOptions, awareness: Awareness, isClosed: () => boolean): Channel {
  return session.channel({
    kind: CHANNEL_KIND.awareness,
    name: "awareness",
    key: options.awarenessKey,
    reliable: false,
    onMessage: (from, _docKey, payload) => {
      if (isClosed()) { return; }
      try {
        applyAwarenessUpdate(awareness, payload, { peer: from });
      } catch (error) {
        void options.logger.log("WARN", LOG_MODULE, "Dropped an awareness update that could not be read", { peer: from, error: String(error) });
      }
    },
  });
}

/** Collects the sends in flight so a close can wait for the last presence to leave. */
function sendTracker() {
  const inFlight = new Set<Promise<void>>();
  return {
    track(promise: Promise<void>): void {
      inFlight.add(promise);
      void promise.finally(() => inFlight.delete(promise));
    },
    settled: () => Promise.all(inFlight),
  };
}

interface AwarenessRelay {
  session: PresenceConnection;
  awareness: Awareness;
  channel: Channel;
  reported: Map<PeerId, Set<number>>;
  track(promise: Promise<void>): void;
  isClosed(): boolean;
}

/** Sends the local changes to every peer and the local state to a peer that joins, and drops the states of a peer that leaves; returns the peer unsubscribe. */
function relayAwareness({ session, awareness, channel, reported, track, isClosed }: AwarenessRelay): () => void {
  awareness.on("update", (change: AwarenessChange, origin: unknown) => {
    if (origin === LOCAL_ORIGIN) {
      track(channel.send("all", AWARENESS_DOC_KEY, encodeAwarenessUpdate(awareness, [...change.added, ...change.updated, ...change.removed])));
    } else if (isFromPeer(origin)) {
      rememberReported(reported, origin.peer, change);
    }
  });

  return session.onPeer((peer, joined) => {
    if (isClosed()) { return; }
    if (!joined) { forgetPeer(awareness, reported, peer); }
    else if (awareness.getLocalState() !== null) {
      track(channel.send(peer, AWARENESS_DOC_KEY, encodeAwarenessUpdate(awareness, [awareness.clientID])));
    }
  });
}

export function attachPresence(session: PresenceConnection, options: PresenceOptions): PresenceStore {
  const awareness = new Awareness(new Y.Doc());
  // No presence is announced until the editor sets one.
  awareness.setLocalState(null);
  const reported = new Map<PeerId, Set<number>>();
  const { track, settled } = sendTracker();
  let closed = false;
  let relay: RelayReport | undefined;
  let conversation: { conversation: ConversationPresence | null } | undefined;
  const channel = openChannel(session, options, awareness, () => closed);
  const stopPeers = relayAwareness({ session, awareness, channel, reported, track, isClosed: () => closed });

  return {
    awareness,
    setLocal: (state) => awareness.setLocalState({ ...state, ...relay, ...conversation }),
    setRelay: (report) => {
      relay = { relay: report.relay, relaysDown: { ...report.relaysDown } };
      const current = awareness.getLocalState();
      if (current !== null) { awareness.setLocalState({ ...current, ...relay }); }
    },
    setConversation: (next) => {
      conversation = { conversation: next === null ? null : { path: next.path, typing: next.typing } };
      const current = awareness.getLocalState();
      if (current !== null) { awareness.setLocalState({ ...current, ...conversation }); }
    },
    remote: () => wellFormedRemote(awareness),
    isLowestId: () => [...awareness.getStates()].every(([id, state]) => id >= awareness.clientID || onOtherRelay(state, relay)),
    reportsOtherRelay: (peer) => [...(reported.get(peer) ?? [])].some((id) => onOtherRelay(awareness.states.get(id), relay)),
    close: async () => {
      if (closed) { return; }
      awareness.setLocalState(null);
      await settled();
      closed = true;
      stopPeers();
      // PLATFORM: y-protocols runs a real interval that keeps a process alive until the awareness is destroyed.
      awareness.destroy();
    },
  };
}
