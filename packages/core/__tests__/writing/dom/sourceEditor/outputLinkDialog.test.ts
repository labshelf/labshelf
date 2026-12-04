/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Tests the Link Output dialog in a project with no linked source yet: "New source…" can be chosen, so the first source can be made, and focus starts on it.
import { pickOutputLink } from "../../../../src/writing/dom/sourceEditor/outputLinkDialog";

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => { document.body.innerHTML = ""; });

describe("pickOutputLink with no source (qa_link L1)", () => {
  it("does not preselect New source…, so choosing it fires a change", async () => {
    const links = { read: async () => ({ file: { sources: {} } }) } as never;
    void pickOutputLink(links, {} as never, "latex", "main.tex");
    await flush();
    const picker = document.querySelector<HTMLSelectElement>("select")!;
    expect([...picker.options].map((option) => option.text)).toEqual(["No source yet", "New source…"]);
    expect(picker.selectedOptions[0]!.text).toBe("No source yet");
  });

  it("takes focus into the Source picker, so typing does not edit the manuscript behind it (qa_cons3 C13)", async () => {
    const manuscript = document.createElement("textarea");
    document.body.append(manuscript);
    manuscript.focus();
    const links = { read: async () => ({ file: { sources: {} } }) } as never;
    void pickOutputLink(links, {} as never, "latex", "main.tex");
    await flush();
    expect(document.activeElement).toBe(document.querySelector('select[aria-label="Source"]'));
    expect(document.body.textContent).toContain("Choose New source…");
  });
});
