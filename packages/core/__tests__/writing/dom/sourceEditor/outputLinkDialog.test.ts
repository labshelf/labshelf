/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Tests the Link Output dialog in a project with no linked source yet: "New source…" can be chosen, so the first source can be made.
import { pickOutputLink } from "../../../../src/writing/dom/sourceEditor/outputLinkDialog";

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("pickOutputLink with no source (qa_link L1)", () => {
  it("does not preselect New source…, so choosing it fires a change", async () => {
    const links = { read: async () => ({ file: { sources: {} } }) } as never;
    void pickOutputLink(links, {} as never, "latex", "main.tex");
    await flush();
    const picker = document.querySelector<HTMLSelectElement>("select")!;
    expect([...picker.options].map((option) => option.text)).toEqual(["No source yet", "New source…"]);
    expect(picker.selectedOptions[0]!.text).toBe("No source yet");
  });
});
