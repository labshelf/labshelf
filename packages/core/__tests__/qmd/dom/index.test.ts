/** @jest-environment jsdom */
/** Tests the notes file mount through the module's index: Run all writes every cell's output through a host that echoes its saves (G01 of the 0.0.4 QA). */
import { mountNoteFile } from "../../../src/qmd/dom/index";
import { noteItemBodyEdit } from "../../../src/qmd/noteFileEdit";
import type { CellRequest, CellResult } from "../../../src/qmd/compute/index";

const ID_A = "n-01JABCDEFGHJKMNPQRSTVWXYZ0";

function mount(text: string, extra: Partial<Parameters<typeof mountNoteFile>[1]> = {}) {
  const host = document.body.appendChild(document.createElement("div"));
  const handle = mountNoteFile(host, { text, noteKey: "file:six.qmd", save: () => undefined, ...extra });
  return { host, handle };
}

afterEach(() => { document.body.replaceChildren(); });

// Run all on a notes file whose host echoes each save back as the file's new text (the VS Code notes editor: a save becomes a document edit and
// the document change is posted back as update). The echo of a save lands while the cell after next runs, as with instant cells in VS Code.
describe("Run all of a notes file whose host echoes its saves", () => {
  const cellOf = (label: string, code: string): string => `\`\`\`{python}\n#| label: ${label}\n${code}\n\`\`\`\n`;
  const fileOf = (body: string): string => `::: {#${ID_A} .labshelf-item}\n${body}:::\n`;
  const outputsIn = (text: string): string[] => [...text.matchAll(/\.labshelf-output cell="([^"]+)"/g)].map((match) => match[1]!);
  const settle = (ms = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

  /** The host applies each save to its text at once and queues the text it would post; `deliver(keep)` posts all but the last `keep` queued texts. */
  function echoHost(initial: string) {
    let text = initial;
    const queue: string[] = [];
    let handle: ReturnType<typeof mountNoteFile> | undefined;
    const apply = (itemId: string, body: string): void => {
      const edit = noteItemBodyEdit(text, itemId, body);
      if (!edit) return;
      text = text.slice(0, edit.start) + edit.insert + text.slice(edit.end);
      queue.push(text);
    };
    return {
      text: () => text, apply, bind: (next: ReturnType<typeof mountNoteFile>) => { handle = next; },
      deliver(keep: number) { while (queue.length > keep) handle?.update(queue.shift()!); },
      /** An edit of the file from outside the page (a disk reload), posted like any document change. */
      external(change: (text: string) => string) { text = change(text); queue.push(text); },
    };
  }

  async function runAll(body: string, result: (request: CellRequest) => Partial<CellResult>, during?: (host: ReturnType<typeof echoHost>, run: number) => void) {
    const host = echoHost(fileOf(body));
    let runs = 0;
    const runCell = async (request: CellRequest): Promise<CellResult> => {
      runs += 1;
      during?.(host, runs);
      host.deliver(1);
      return { status: "ok", language: "python", durationMs: 1, ...result(request) };
    };
    const { host: el, handle } = mount(host.text(), { save: (id, next) => host.apply(id, next), cells: { runCell } });
    host.bind(handle);
    el.querySelector<HTMLButtonElement>(".qmd-note-run-all")!.click();
    const end = Date.now() + 5000;
    while ((runs === 0 || el.querySelector(".qmd-run-status-progress, .qmd-run-status-running")) && Date.now() < end) await settle(5);
    await settle(20);
    host.deliver(0);
    await settle(20);
    return { el, host, runs: () => runs };
  }

  it("six instant cells give six outputs, in the file and in the view, with no cell marked out of date", async () => {
    const labels = ["s0", "s1", "s2", "s3", "s4", "s5"];
    const body = labels.map((label, i) => cellOf(label, `v${i} = ${i}*10; v${i}`)).join("\n");
    const { el, host, runs } = await runAll(body, (request) => ({ text: `ran ${request.code}` }));
    expect(runs()).toBe(6);
    expect(outputsIn(host.text())).toEqual(labels);
    expect(el.querySelectorAll(".qmd-output:not(.qmd-cell-preview)")).toHaveLength(6);
    expect(el.textContent).not.toContain("not run");
    expect(el.querySelectorAll(".qmd-output-caption-maybe")).toHaveLength(0);
  });

  it("keeps a large print output and marks no cell below it out of date after Run all", async () => {
    const big = Array.from({ length: 20000 }, (_, i) => `${i} ${"x".repeat(50)}`).join("\n");
    const body = [cellOf("a", "a = 1"), cellOf("b", "b = 2"), cellOf("bigprint", 'for i in range(20000): print(i, "x"*50)'), cellOf("stderr", "import sys; sys.stderr.write('w')")].join("\n");
    const { el, host } = await runAll(body, (request) => ({ text: request.code.startsWith("for") ? big : "ok" }));
    expect(outputsIn(host.text())).toEqual(["a", "b", "bigprint", "stderr"]);
    expect(host.text()).toContain("19999 xxxxx");
    expect(el.querySelectorAll(".qmd-output-caption-maybe")).toHaveLength(0);
  });

  it("keeps an edit made to the file outside the page while Run all writes outputs", async () => {
    const body = [cellOf("s0", "1"), cellOf("s1", "2"), cellOf("s2", "3")].join("\n") + "\nEdited outside? no.\n";
    const { host } = await runAll(body, () => ({ text: "ok" }), (h, run) => { if (run === 2) h.external((text) => text.replace("Edited outside? no.", "Edited outside.")); });
    expect(host.text()).toContain("Edited outside.");
    expect(outputsIn(host.text())).toEqual(["s0", "s1", "s2"]);
  });
});
