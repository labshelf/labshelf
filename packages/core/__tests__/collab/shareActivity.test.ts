/** Verifies the share's owner and last edit in its index: written once, the relay fallback, local edits only, the throttle and the facts. */
import * as Y from "yjs";
import {
  ACTIVITY_ORIGIN, createShareIndexDoc, readLastEdit, readShareFacts, readShareIndexDocActivity, readShareOwner, trackLocalEdits, writeShareOwner,
} from "../../src/collab/index";
import { INDEX_DOC_KEY } from "../../src/collab/docSync";
import { DISK_ORIGIN } from "../../src/collab/mirror/fileReconcile";
import type { SessionScheduler } from "../../src/collab/channel";

const REMOTE = Symbol("remote");

function createClock(): SessionScheduler & { advance(ms: number): void } {
  let now = 1_000;
  let timers: { at: number; fn: () => void }[] = [];
  return {
    now: () => now,
    after: (ms, fn) => {
      const timer = { at: now + ms, fn };
      timers.push(timer);
      return () => { timers = timers.filter((other) => other !== timer); };
    },
    advance(ms) {
      now += ms;
      const due = timers.filter((timer) => timer.at <= now);
      timers = timers.filter((timer) => timer.at > now);
      due.forEach((timer) => timer.fn());
    },
  };
}

function createSession() {
  const index = new Y.Doc();
  const docs = new Map<string, Y.Doc>([[INDEX_DOC_KEY, index]]);
  const listeners = new Set<(key: string, doc: Y.Doc) => void>();
  return {
    index, remoteOrigin: REMOTE as unknown,
    docs: () => docs,
    onDoc: (listener: (key: string, doc: Y.Doc) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    open(path: string): Y.Doc {
      const doc = new Y.Doc();
      docs.set(path, doc);
      listeners.forEach((listener) => listener(path, doc));
      return doc;
    },
  };
}

const type = (doc: Y.Doc, text: string, origin: unknown): void => doc.transact(() => doc.getText("content").insert(0, text), origin);

describe("share owner", () => {
  it("is written once on share and never replaced", () => {
    const index = new Y.Doc();
    createShareIndexDoc(index, "project", "Ada");
    createShareIndexDoc(index, "project", "Bob");
    expect(writeShareOwner(index, "Carl")).toBe(false);
    expect(index.getMap("share").get("owner")).toBe("Ada");
    expect(readShareOwner(index)).toBe("Ada");
  });

  it("falls back to the first relay's addedBy for a share without one", () => {
    const index = new Y.Doc();
    createShareIndexDoc(index);
    expect(readShareOwner(index)).toBeUndefined();
    index.getArray("relays").push([{ url: "https://one.example", addedBy: "Ada" }, { url: "https://two.example", addedBy: "Bob" }]);
    expect(readShareOwner(index)).toBe("Ada");
    index.getMap("share").set("owner", 42);
    expect(readShareOwner(index)).toBe("Ada");
  });
});

describe("last edit", () => {
  it("is written on a local edit and not on a remote update", () => {
    const clock = createClock();
    const session = createSession();
    const tracker = trackLocalEdits(session, { self: () => "Ada", scheduler: clock });
    const doc = session.open("main.tex");
    type(doc, "peer", REMOTE);
    expect(readLastEdit(session.index)).toBeUndefined();
    type(doc, "mine", DISK_ORIGIN);
    expect(readLastEdit(session.index)).toEqual({ by: "Ada", at: 1_000 });
    tracker.close();
  });

  it("counts the index changes the mirror makes from disk but not other index writes", () => {
    const clock = createClock();
    const session = createSession();
    const tracker = trackLocalEdits(session, { self: () => "Ada", scheduler: clock });
    session.index.getMap("written").set("x", 1);
    session.index.transact(() => session.index.getMap("comments").set("t", 1), REMOTE);
    expect(readLastEdit(session.index)).toBeUndefined();
    session.index.transact(() => session.index.getMap("files").set("a.png", { kind: "blob", hash: "h" }), DISK_ORIGIN);
    expect(readLastEdit(session.index)?.by).toBe("Ada");
    tracker.close();
  });

  it("writes at most once per throttle window, keeping the newest time, and flushes on close", () => {
    const clock = createClock();
    const session = createSession();
    const doc = session.open("main.tex");
    const tracker = trackLocalEdits(session, { self: () => "Ada", scheduler: clock, throttleMs: 30_000 });
    let writes = 0;
    session.index.on("update", (_update: Uint8Array, origin: unknown) => { if (origin === ACTIVITY_ORIGIN) { writes += 1; } });
    type(doc, "a", "editor");
    clock.advance(5_000);
    type(doc, "b", "editor");
    clock.advance(10_000);
    type(doc, "c", "editor");
    expect(writes).toBe(1);
    expect(readLastEdit(session.index)?.at).toBe(1_000);
    clock.advance(15_000);
    expect(writes).toBe(2);
    expect(readLastEdit(session.index)?.at).toBe(16_000);
    clock.advance(1_000);
    type(doc, "d", "editor");
    expect(writes).toBe(2);
    tracker.close();
    expect(writes).toBe(3);
    expect(readLastEdit(session.index)?.at).toBe(32_000);
  });

  it("never replaces a newer edit with an older one", () => {
    const clock = createClock();
    const session = createSession();
    readShareIndexDocActivity(session.index).set("lastEdit", { by: "Bob", at: 5_000 });
    const tracker = trackLocalEdits(session, { self: () => "Ada", scheduler: clock });
    type(session.open("a.tex"), "x", "editor");
    expect(readLastEdit(session.index)).toEqual({ by: "Bob", at: 5_000 });
    tracker.close();
  });
});

describe("share facts", () => {
  it("leaves out an owner that is this user and marks this user's own last edit", () => {
    const index = new Y.Doc();
    createShareIndexDoc(index, "project", "Ada");
    readShareIndexDocActivity(index).set("lastEdit", { by: "Ada", at: 1 });
    expect(readShareFacts(index, "Ada")).toEqual({ modifiedBy: { name: "Ada", self: true } });
    expect(readShareFacts(index, "Bob")).toEqual({ owner: "Ada", modifiedBy: { name: "Ada", self: false } });
  });

  it("ignores a malformed last edit and keeps unknown keys", () => {
    const index = new Y.Doc();
    const activity = readShareIndexDocActivity(index);
    activity.set("future", "kept");
    for (const value of [null, "Ada", { by: "Ada" }, { by: 1, at: 2 }, { by: "Ada", at: Number.NaN }, { by: "", at: 3 }]) {
      activity.set("lastEdit", value);
      expect(readLastEdit(index)).toBeUndefined();
      expect(readShareFacts(index, "Ada")).toEqual({});
    }
    activity.set("lastEdit", { by: "Bob", at: 9, extra: true });
    expect(readLastEdit(index)).toEqual({ by: "Bob", at: 9 });
    expect(activity.get("future")).toBe("kept");
  });
});
