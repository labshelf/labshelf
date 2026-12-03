/** @jest-environment jsdom */
// Tests that the share dialogs refuse a path without papers and a link that does not parse, and that a folder's share dialog makes its link.
import { runImportShareLinkDialog, runShareFolderDialog } from "../../../src/share/dom/index.js";
import { fakeHost } from "../../collab/dom/fakeHost";

const input = (): HTMLInputElement => document.querySelector<HTMLInputElement>(".ls-quick input")!;
const message = (): Element => document.querySelector(".ls-quick-msg")!;
const type = (text: string): void => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); };
const enter = (): void => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); };

afterEach(() => { document.body.innerHTML = ""; });

describe("import shared link dialog", () => {
  it("names the parse error as the user types a malformed link and never imports it", () => {
    const host = fakeHost();
    void runImportShareLinkDialog(host);
    type("https://labshelf.org/s/#bad");
    expect(input().getAttribute("aria-invalid")).toBe("true");
    expect(message().textContent).toContain("notShareLink");
    enter();
    expect(document.querySelector(".ls-quick")).not.toBeNull();
    expect(host.importLink).not.toHaveBeenCalled();
  });

  it("accepts a well-formed link", () => {
    void runImportShareLinkDialog(fakeHost());
    type("https://labshelf.org/s/#relay.example.workers.dev.DOVu8neJE_p2eK3MMgOCFg");
    expect(input().getAttribute("aria-invalid")).toBe("false");
  });
});

describe("share folder dialog", () => {
  it("never shares a path that holds no papers", async () => {
    const host = fakeHost();
    await runShareFolderDialog(host, "empty");
    expect(host.shareFolder).not.toHaveBeenCalled();
  });
});

describe("share folder dialog", () => {
  const flush = async (): Promise<void> => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); };
  const clickText = (text: string): void => [...document.querySelectorAll("button")].find((b) => b.textContent === text)!.click();

  it("creates the link with the annotations choice and shows it to copy", async () => {
    const host = fakeHost({
      shareableFolder: jest.fn(async () => ({ path: "papers/a", label: "Reading", count: 2 })),
      shareFolder: jest.fn(async () => ({ kind: "shared" as const, link: "https://relay/s#k" })),
    });
    void runShareFolderDialog(host, "papers/a");
    await flush();
    const option = document.querySelector<HTMLInputElement>(".ls-share-option input")!;
    option.click();
    clickText("Create link");
    await flush();
    expect(host.shareFolder).toHaveBeenCalledWith("papers/a", false, expect.any(Function));
    expect(document.querySelector<HTMLInputElement>(".ls-share-link")!.value).toBe("https://relay/s#k");
  });
});
