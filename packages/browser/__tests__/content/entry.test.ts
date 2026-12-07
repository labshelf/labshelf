/**
 * @jest-environment jsdom
 * @jest-environment-options {"url": "https://scholar.google.com/scholar?q=x", "customExportConditions": ["node", "node-addons"]}
 */
// Spec site-access-gaps, gaps.a1: on a Scholar page, a save that missed its PDF for want of site access leads to the Publisher sites
// card in Settings instead of the usual "No PDF found" dialog; any other miss keeps the usual dialog.
const mockSend = jest.fn();
jest.mock("../../src/platform", () => ({ sendRuntime: (message: unknown) => mockSend(message) }));
jest.mock("@labshelf/core/styles/tokens.css", () => ({ __esModule: true, default: "" }), { virtual: true });
jest.mock("@labshelf/core/styles/code-themes.css", () => ({ __esModule: true, default: "" }), { virtual: true });
jest.mock("@labshelf/core/styles/base.css", () => ({ __esModule: true, default: "" }), { virtual: true });

const RESULT = `
  <div class="gs_r gs_or" data-cid="c1">
    <div class="gs_ri">
      <h3 class="gs_rt"><a id="a1" href="https://example.org/paper">Deep learning of small things</a></h3>
      <div class="gs_a">A Smith, B Jones - Journal of Things, 2020 - example.org</div>
    </div>
  </div>`;

const baseMiss = { tried: 0, sources: [] as string[], blocked: false, needsLogin: false };
const needsAccessMiss = { ...baseMiss, needsSiteAccess: true };

type SentMessage = { type: string; ifNoPdf?: string; [key: string]: unknown };
const sent = (type: string): SentMessage[] => mockSend.mock.calls.map((c) => c[0] as SentMessage).filter((m) => m.type === type);

/** Answers library.lookup with no known papers and every searchHit.save with the next queued reply. */
function answerWith(...saves: unknown[]): void {
  const queue = [...saves];
  mockSend.mockImplementation(async (message: SentMessage) => {
    if (message.type === "library.lookup") return {};
    if (message.type === "searchHit.save") return queue.length > 1 ? queue.shift() : queue[0];
    return undefined;
  });
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

/** Mounts the content script over one Scholar result. */
async function load(): Promise<void> {
  jest.resetModules();
  document.body.innerHTML = RESULT;
  document.querySelectorAll('[data-lsx="overlay"]').forEach((el) => el.remove());
  jest.requireActual("../../src/content/entry");
  await flush();
}

function mainButton(): HTMLButtonElement {
  const host = document.querySelector('[data-lsx="button"]') as HTMLElement;
  return host.shadowRoot!.querySelector<HTMLButtonElement>(".lsx-main")!;
}

function buttonBox(): HTMLElement {
  const host = document.querySelector('[data-lsx="button"]') as HTMLElement;
  return host.shadowRoot!.querySelector<HTMLElement>(".lsx")!;
}

function dialog(): HTMLElement | null {
  const overlay = document.querySelector('[data-lsx="overlay"]') as HTMLElement | null;
  return overlay?.shadowRoot?.querySelector<HTMLElement>(".ls-dialog") ?? null;
}

const dialogButtons = (): string[] => [...dialog()!.querySelectorAll("button")].map((b) => b.textContent ?? "");
const press = (label: string): void => {
  [...dialog()!.querySelectorAll("button")].find((b) => b.textContent === label)!.click();
};

/** Clicks the button and waits until the save's reply has shown its dialog. */
async function clickAndWait(): Promise<void> {
  mainButton().click();
  await flush();
}

beforeEach(() => {
  mockSend.mockReset();
});

describe("a Scholar button whose save missed its PDF", () => {
  it("gaps.a1 shows the Allow access to publisher sites dialog when the miss needs site access", async () => {
    answerWith({ status: "no-pdf", title: "Deep learning of small things", miss: needsAccessMiss });
    await load();
    await clickAndWait();
    expect(dialog()).not.toBeNull();
    expect(dialog()!.querySelector(".ls-dialog-title")!.textContent).toBe("Allow access to publisher sites");
  });

  it("gaps.a1 offers Save without PDF and Open Settings when the miss needs site access", async () => {
    answerWith({ status: "no-pdf", title: "Deep learning of small things", miss: needsAccessMiss });
    await load();
    await clickAndWait();
    expect(dialogButtons()).toEqual(expect.arrayContaining(["Save without PDF", "Open Settings"]));
  });

  it("gaps.a1 does not offer Search again when the miss needs site access", async () => {
    answerWith({ status: "no-pdf", title: "Deep learning of small things", miss: needsAccessMiss });
    await load();
    await clickAndWait();
    expect(dialogButtons()).not.toContain("Search again");
  });

  it("gaps.a1 does not offer Ask the author when the miss needs site access", async () => {
    answerWith({ status: "no-pdf", title: "Deep learning of small things", miss: needsAccessMiss });
    await load();
    await clickAndWait();
    expect(dialogButtons().some((label) => /author/i.test(label))).toBe(false);
  });

  it("8.4 Open Settings opens the site's options page in a new tab and sends no runtime message for it", async () => {
    const open = jest.spyOn(window, "open").mockReturnValue(null);
    answerWith({ status: "no-pdf", title: "Deep learning of small things", miss: needsAccessMiss });
    await load();
    await clickAndWait();
    press("Open Settings");
    await flush();
    expect(open).toHaveBeenCalledWith("https://labshelf.org/app/options/", "_blank", "noopener");
    expect(mockSend.mock.calls.map((c) => (c[0] as SentMessage).type)).not.toContain("settings.openSiteAccess");
    open.mockRestore();
  });

  it("gaps.a1 Open Settings leaves the button idle and saves nothing", async () => {
    answerWith({ status: "no-pdf", title: "Deep learning of small things", miss: needsAccessMiss });
    await load();
    await clickAndWait();
    press("Open Settings");
    await flush();
    expect(buttonBox().dataset["state"]).toBe("idle");
    expect(sent("searchHit.save")).toHaveLength(1);
    expect(dialog()).toBeNull();
  });

  it("gaps.a1 Save without PDF sends searchHit.save again with ifNoPdf save", async () => {
    answerWith(
      { status: "no-pdf", title: "Deep learning of small things", miss: needsAccessMiss },
      { status: "saved", id: "p1", path: "papers/p1", folder: "papers", hasPdf: false, title: "Deep learning of small things", pdfSource: null },
    );
    await load();
    await clickAndWait();
    press("Save without PDF");
    await flush();
    const saves = sent("searchHit.save");
    expect(saves).toHaveLength(2);
    expect(saves[0]!.ifNoPdf).toBe("ask");
    expect(saves[1]!.ifNoPdf).toBe("save");
    expect(sent("settings.openSiteAccess")).toHaveLength(0);
  });

  it("gaps.a1 Cancel leaves the button idle without sending anything more", async () => {
    answerWith({ status: "no-pdf", title: "Deep learning of small things", miss: needsAccessMiss });
    await load();
    await clickAndWait();
    press("Cancel");
    await flush();
    expect(buttonBox().dataset["state"]).toBe("idle");
    expect(sent("searchHit.save")).toHaveLength(1);
    expect(sent("settings.openSiteAccess")).toHaveLength(0);
  });

  it("gaps.a1 a miss without needsSiteAccess still shows Search again", async () => {
    answerWith({ status: "no-pdf", title: "Deep learning of small things", miss: { ...baseMiss, tried: 2, sources: ["unpaywall"] } });
    await load();
    await clickAndWait();
    expect(dialog()!.querySelector(".ls-dialog-title")!.textContent).toBe("No PDF found");
    expect(dialogButtons()).toContain("Search again");
    expect(dialogButtons()).not.toContain("Open Settings");
  });
});
