/** Verifies the project list's share facts: read from the connected share only, and a debounced change on connect and on index changes. */
import * as Y from "yjs";
import { createProjectShareFacts, createShareIndexDoc, readShareIndexDocActivity } from "../../../src/collab/index";
import type { SessionScheduler } from "../../../src/collab/channel";

function createClock(): SessionScheduler & { advance(ms: number): void } {
  let now = 0;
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

function setup() {
  const clock = createClock();
  const connections: { shareId: string; session: { index: Y.Doc } }[] = [];
  const listeners = new Set<() => void>();
  const source = createProjectShareFacts({
    connection: (shareId) => connections.find((connection) => connection.shareId === shareId) as never,
    connections: () => connections as never,
    onConnectionsChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    self: () => "Ada",
    scheduler: clock,
    debounceMs: 2_000,
  });
  const connect = (shareId: string, index: Y.Doc): void => {
    connections.push({ shareId, session: { index } });
    listeners.forEach((listener) => listener());
  };
  return { clock, source, connect };
}

describe("createProjectShareFacts", () => {
  it("answers undefined for a share not connected here and the facts of a connected one", async () => {
    const { source, connect } = setup();
    expect(await source.facts("s1")).toBeUndefined();
    const index = new Y.Doc();
    createShareIndexDoc(index, "project", "Bob");
    readShareIndexDocActivity(index).set("lastEdit", { by: "Ada", at: 5 });
    connect("s1", index);
    expect(await source.facts("s1")).toEqual({ owner: "Bob", modifiedBy: { name: "Ada", self: true } });
    source.dispose();
  });

  it("fires once, debounced, when a share connects and when its activity changes", () => {
    const { clock, source, connect } = setup();
    const changed = jest.fn();
    source.onChange(changed);
    const index = new Y.Doc();
    connect("s1", index);
    readShareIndexDocActivity(index).set("lastEdit", { by: "Bob", at: 1 });
    clock.advance(1_999);
    expect(changed).not.toHaveBeenCalled();
    clock.advance(1);
    expect(changed).toHaveBeenCalledTimes(1);
    index.getMap("share").set("owner", "Bob");
    clock.advance(2_000);
    expect(changed).toHaveBeenCalledTimes(2);
    index.getMap("files").set("a.tex", { kind: "text" });
    clock.advance(2_000);
    expect(changed).toHaveBeenCalledTimes(2);
    source.dispose();
    readShareIndexDocActivity(index).set("lastEdit", { by: "Bob", at: 2 });
    clock.advance(2_000);
    expect(changed).toHaveBeenCalledTimes(2);
  });
});
