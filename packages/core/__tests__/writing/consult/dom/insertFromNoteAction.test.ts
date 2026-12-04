/** @jest-environment jsdom */
// Tests that a consult surface that writes can insert from a note: the editor's ConsultActions carry Insert from note, and Consult's chooser offers it.
import type { ConsultEntry, ConsultReply, ConsultRequest } from "../../../../src/writing/consult/consultRequests";
import type { ConsultActions } from "../../../../src/writing/consult/dom/consultActions";
import { createConsult, type Consult } from "../../../../src/writing/consult/dom/createConsult";
import { createEditorConsultActions } from "../../../../src/writing/consult/dom/editorActions";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
async function flush(): Promise<void> { for (let i = 0; i < 6; i += 1) { await sleep(0); } }

const NOTE: ConsultEntry = { ref: { kind: "paperNotes", paperId: "p1" }, label: "Notes of Paper" };
const scopedCiting = { cite: jest.fn(async () => undefined), text: jest.fn(async () => "\\cite{k}") } as never;

let current: Consult | undefined;
afterEach(async () => { await current?.dispose(); current = undefined; document.body.replaceChildren(); });

function make(actions: ConsultActions): Consult {
  const client = async (request: ConsultRequest): Promise<ConsultReply> =>
    request.kind === "list" ? { ok: true, value: { kind: "entries", entries: [NOTE], canBrowse: false } } : { ok: true, value: { kind: "opened" } };
  return createConsult({
    client, openFile: async () => { throw new Error("no file in this test"); }, pdfSource: () => { throw new Error("no PDF in this test"); },
    root: document.body.appendChild(document.createElement("div")), actions: () => actions,
  });
}

describe("Insert from note in the consult surface", () => {
  it("the editor's consult actions insert from a note through the editor's note links", () => {
    const insert = jest.fn(async () => undefined);
    const actions = createEditorConsultActions({ scopedCiting, insertCodeExcerpt: undefined, outputLinks: undefined, noteLinks: { insert } } as never)!;
    (actions as ConsultActions & { insertFromNote?(): void }).insertFromNote!();
    expect(insert).toHaveBeenCalledTimes(1);
  });

  it("Consult's chooser offers Insert from note… on the Notes list and runs it", async () => {
    const insertFromNote = jest.fn();
    current = make({ cite: jest.fn(), citationText: jest.fn(), insertFromNote } as never);
    current.choose("notes");
    await flush();
    const row = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((each) => each.querySelector(".label")?.textContent === "Insert from note…");
    expect(row).toBeDefined();
    row!.click();
    expect(insertFromNote).toHaveBeenCalledTimes(1);
  });
});
