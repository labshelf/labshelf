/** Verifies that edits two members made to the same lines without seeing each other are reported, and that shared or distant edits are not. */
import * as Y from "yjs";
import { trackOfflineConflicts, type OfflineConflict } from "../../src/collab/index";

const REMOTE = Symbol("remote");
const BASE = "\\title{T}\n\\date{}\n\\begin{document}\n";

/** A session over one text doc whose peers count and peer catch-ups the test controls. */
function createSession(base: Y.Doc) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(base));
  const catchUps = new Set<(docKey: string) => void>();
  const session = {
    remoteOrigin: REMOTE as unknown,
    peers: [] as string[],
    docs: () => new Map([["main.tex", doc]]),
    onDoc: () => () => undefined,
    onPeerCatchUp: (listener: (docKey: string) => void) => { catchUps.add(listener); return () => { catchUps.delete(listener); }; },
  };
  const conflicts: OfflineConflict[] = [];
  const tracker = trackOfflineConflicts(session, (conflict) => conflicts.push(conflict));
  return {
    doc, session, conflicts, tracker,
    text: () => doc.getText("content"),
    receive: (other: Y.Doc, catchUp = false) => {
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(other, Y.encodeStateVector(doc)), REMOTE);
      if (catchUp) { catchUps.forEach((listener) => listener("main.tex")); }
    },
  };
}

function setup() {
  const base = new Y.Doc();
  base.getText("content").insert(0, BASE);
  return { a: createSession(base), b: createSession(base) };
}

const endOfDate = BASE.indexOf("{}\n") + 2;

describe("offline conflicts", () => {
  it("reports the line both members changed while offline, on both sides", () => {
    const { a, b } = setup();
    a.text().insert(endOfDate, " % offline-A");
    b.text().insert(endOfDate, " % offline-B");

    b.receive(a.doc);
    a.receive(b.doc);

    expect(a.text().toString()).toBe(b.text().toString());
    expect(a.conflicts).toEqual([{ path: "main.tex", lines: [{ from: 2, to: 2 }] }]);
    expect(b.conflicts).toEqual([{ path: "main.tex", lines: [{ from: 2, to: 2 }] }]);
  });

  it("counts a deletion on one side against an insertion on the same line", () => {
    const { a, b } = setup();
    a.text().delete(BASE.indexOf("\\date"), 1);
    b.text().insert(endOfDate, " % B");

    a.receive(b.doc);
    expect(a.conflicts).toEqual([{ path: "main.tex", lines: [{ from: 2, to: 2 }] }]);
  });

  it("does not report edits to different lines", () => {
    const { a, b } = setup();
    a.text().insert(1, "x");
    b.text().insert(endOfDate, " % B");

    a.receive(b.doc);
    b.receive(a.doc);
    expect([...a.conflicts, ...b.conflicts]).toEqual([]);
  });

  it("does not report edits made while a peer was connected", () => {
    const { a, b } = setup();
    a.session.peers = ["b"];
    a.text().insert(endOfDate, " % A");
    b.receive(a.doc);
    b.text().insert(endOfDate + " % A".length, " and B");

    a.receive(b.doc);
    expect(a.conflicts).toEqual([]);
  });

  it("stops comparing once a peer's catch-up has arrived", () => {
    const { a, b } = setup();
    a.text().insert(endOfDate, " % A");
    a.receive(b.doc, true);
    b.receive(a.doc);
    b.text().insert(endOfDate + " % A".length, " and B");

    a.receive(b.doc);
    expect(a.conflicts).toEqual([]);
  });
});
