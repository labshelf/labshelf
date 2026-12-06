/**
 * @jest-environment jsdom
 */
// Spec site-access-allow, library UI half: the host message author.needsSiteAccess ("Ask the author sent nothing: the authors'
// address is looked up on publisher sites and the host has no access to them") opens a dialog. With a host that can ask for the
// grant, Allow asks inside the click and then posts paper.askAuthor again; without one the dialog only explains.
import { DEFAULT_PREFS, createLoopbackTransport, type HostToUi, type UiToHost } from "@labshelf/core";
import { mountLibraryUi } from "../../../src/libraryUi/dom";
import { paper, LABELS } from "./mountHarness";

const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

/** Mounts the library UI; `requestSiteAccess` is what the host passes into the page, when it can. */
function mount(requestSiteAccess?: () => Promise<boolean>) {
  document.body.innerHTML = "";
  Element.prototype.scrollIntoView = () => undefined;
  const { ui, host } = createLoopbackTransport();
  const sent: UiToHost[] = [];
  host.subscribe((m) => sent.push(m));
  const container = document.createElement("div");
  document.body.append(container);
  const lib = mountLibraryUi(container, {
    transport: ui, capabilities: { askAuthor: true }, labels: LABELS, withDetail: true,
    prefs: { load: () => ({ ...DEFAULT_PREFS }), save: () => undefined },
    ...(requestSiteAccess ? { requestSiteAccess } : {}),
  });
  host.post({ type: "snapshot", snapshot: JSON.parse(JSON.stringify({ folders: [], papers: [paper("a", "papers", { title: "Alpha" })], pdfDirs: [], stats: {} })) });
  const needsAccess = (id = "a"): void => host.post({ type: "author.needsSiteAccess", id } as unknown as HostToUi);
  return { sent, dispose: () => lib.dispose(), needsAccess };
}

/** A request that records each call and resolves when the test answers. */
function accessRequest() {
  const calls: number[] = [];
  let answer: (granted: boolean) => void = () => undefined;
  const request = (): Promise<boolean> => { calls.push(calls.length); return new Promise<boolean>((resolve) => { answer = resolve; }); };
  return { request, calls, answer: (granted: boolean) => answer(granted) };
}

const buttons = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>(".ls-dialog button")];
const labels = (): string[] => buttons().map((b) => b.textContent ?? "");
const press = (label: string): void => buttons().find((b) => b.textContent === label)!.click();
const askedAuthor = (sent: UiToHost[]): UiToHost[] => sent.filter((m) => m.type === "paper.askAuthor");

afterEach(() => { document.body.innerHTML = ""; });

describe("author.needsSiteAccess in a library UI that can ask for site access", () => {
  it("allow.c1 shows a dialog titled Allow access to publisher sites with an Allow button", async () => {
    const access = accessRequest();
    const t = mount(access.request);
    t.needsAccess();
    await flush();
    expect(document.querySelector(".ls-dialog-title")?.textContent).toBe("Allow access to publisher sites");
    expect(labels()).toContain("Allow");
    expect(access.calls).toHaveLength(0);
    t.dispose();
  });

  it("allow.c1 names the paper by its title in the message and says nothing was sent", async () => {
    const t = mount(accessRequest().request);
    t.needsAccess();
    await flush();
    const message = document.querySelector(".ls-dialog-msg")?.textContent ?? "";
    expect(message).toContain("\"Alpha\"");
    expect(message).toContain("publisher sites");
    expect(message).toContain("Nothing was sent.");
    t.dispose();
  });

  it("allow.c1 names the paper by its id when the library does not hold it", async () => {
    const t = mount(accessRequest().request);
    t.needsAccess("ghost");
    await flush();
    expect(document.querySelector(".ls-dialog-msg")?.textContent).toContain("\"ghost\"");
    t.dispose();
  });

  it("allow.c1 calls requestSiteAccess synchronously inside the Allow click", async () => {
    const access = accessRequest();
    const t = mount(access.request);
    t.needsAccess();
    await flush();
    expect(access.calls).toHaveLength(0);
    press("Allow");
    // Nothing has been awaited since the click: the browser call must already be recorded.
    expect(access.calls).toHaveLength(1);
    access.answer(false);
    await flush();
    t.dispose();
  });

  it("allow.c1 posts paper.askAuthor once when the access is granted", async () => {
    const access = accessRequest();
    const t = mount(access.request);
    t.needsAccess();
    await flush();
    press("Allow");
    expect(askedAuthor(t.sent)).toHaveLength(0);
    access.answer(true);
    await flush();
    expect(askedAuthor(t.sent)).toEqual([{ type: "paper.askAuthor", id: "a" }]);
    expect(document.querySelector(".ls-dialog")).toBeNull();
    t.dispose();
  });

  it("allow.c1 posts nothing when the access is refused", async () => {
    const access = accessRequest();
    const t = mount(access.request);
    t.needsAccess();
    await flush();
    press("Allow");
    access.answer(false);
    await flush();
    expect(askedAuthor(t.sent)).toEqual([]);
    expect(document.querySelector(".ls-dialog")).toBeNull();
    t.dispose();
  });

  it("allow.c1 posts nothing when the access request rejects", async () => {
    const t = mount(() => Promise.reject(new Error("no gesture")));
    t.needsAccess();
    await flush();
    press("Allow");
    await flush();
    expect(askedAuthor(t.sent)).toEqual([]);
    t.dispose();
  });

  it("allow.c1 posts nothing when the dialog is cancelled", async () => {
    const access = accessRequest();
    const t = mount(access.request);
    t.needsAccess();
    await flush();
    const cancel = buttons().find((b) => b.textContent !== "Allow");
    if (cancel) cancel.click();
    else document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flush();
    expect(access.calls).toHaveLength(0);
    expect(askedAuthor(t.sent)).toEqual([]);
    t.dispose();
  });
});

describe("author.needsSiteAccess in a library UI that cannot ask for site access", () => {
  it("allow.c2 shows the Nothing was sent. message with no Allow button", async () => {
    const t = mount();
    t.needsAccess();
    await flush();
    expect(document.querySelector(".ls-dialog")).not.toBeNull();
    expect(document.querySelector(".ls-dialog-msg")?.textContent).toContain("Nothing was sent.");
    expect(labels()).not.toContain("Allow");
    t.dispose();
  });

  it("allow.c2 posts nothing, now or after the dialog is dismissed", async () => {
    const t = mount();
    t.needsAccess();
    await flush();
    expect(askedAuthor(t.sent)).toEqual([]);
    buttons()[0]?.click();
    await flush();
    expect(askedAuthor(t.sent)).toEqual([]);
    t.dispose();
  });
});
