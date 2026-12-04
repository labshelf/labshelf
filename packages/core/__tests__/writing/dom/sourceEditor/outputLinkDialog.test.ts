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

describe("pickOutputLink with a source (G41 qa_cons3 C13)", () => {
  const links = (linkSource: jest.Mock = jest.fn(async () => ({ folder: undefined }))): never =>
    ({ read: async () => ({ file: { sources: { experiments: {} } } }), linkSource }) as never;
  const sourcePicker = (): HTMLSelectElement => document.querySelector<HTMLSelectElement>('select[aria-label="Source"]')!;
  const chooseFolder = (): HTMLButtonElement => [...document.querySelectorAll("button")].find((button) => button.textContent === "Choose folder…")!;

  it("keeps focus on the Source picker when the source is linked and its files are listed", async () => {
    const sources = { status: async () => ({ folder: "/code" }), list: async () => ["out/fig.png"] } as never;
    void pickOutputLink(links(), sources, "latex", "main.tex");
    await flush();
    await flush();
    expect(document.body.textContent).toContain("Pick an output file");
    expect(document.activeElement).toBe(sourcePicker());
  });

  it("does not open the folder picker by itself for a source not linked here: Choose folder… does, and a cancel gives focus back to the popup", async () => {
    const linkSource = jest.fn(async () => ({ folder: undefined }));
    const sources = { status: async () => undefined, list: async () => [] } as never;
    void pickOutputLink(links(linkSource), sources, "latex", "main.tex");
    await flush();
    await flush();
    expect(linkSource).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(sourcePicker());
    expect(document.body.textContent).toContain("not linked to a folder on this computer");
    expect(chooseFolder().style.display).toBe("");
    chooseFolder().click();
    await flush();
    await flush();
    expect(linkSource).toHaveBeenCalledWith("experiments");
    expect(document.activeElement).toBe(chooseFolder());
  });
});
