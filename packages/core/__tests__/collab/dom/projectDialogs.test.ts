/** @jest-environment jsdom */
import { runJoinProjectDialog, runLeaveProjectDialog, runShareProjectDialog, createProjectShareMenuEntries } from "../../../src/collab/dom/index.js";
import type { ContactView } from "../../../src/share/index.js";
import { clickButton, fakeHost, tick } from "./fakeHost";

afterEach(() => { document.body.innerHTML = ""; });

const flush = async (): Promise<void> => { for (let i = 0; i < 4; i++) await tick(); };

describe("join dialog", () => {
  it("aborts the signal when the user cancels the wait", async () => {
    let signal!: AbortSignal;
    const host = fakeHost({ joinProject: jest.fn((_i, s) => new Promise(() => { signal = s; })) });
    void runJoinProjectDialog(host, "labshelf://join#x");
    await tick();
    clickButton("Cancel");
    expect(signal.aborted).toBe(true);
  });

  it("never opens the project after a refusal", async () => {
    const host = fakeHost({ joinProject: jest.fn(async () => ({ kind: "refused" as const, problem: "no" })) });
    const done = runJoinProjectDialog(host, "labshelf://join#x");
    await tick();
    clickButton("OK");
    await done;
    expect(host.openProject).not.toHaveBeenCalled();
  });
});

const linkField = (): HTMLInputElement | null => document.querySelector<HTMLInputElement>(".ls-share-link");

describe("share dialog", () => {
  it("shows the problem of a shared project with its invite link and no warning icon", async () => {
    const problem = "Edits are not written to disk: QuotaExceededError";
    const host = fakeHost({ projectStatus: jest.fn(async () => ({ kind: "shared" as const, connected: true, problem })) });
    void runShareProjectDialog(host, "p1");
    await flush();
    expect(linkField()?.value).toBe("labshelf://join#x");
    expect(document.body.textContent).toContain(problem);
    expect(document.querySelector(".ls-dialog-head")).toBeNull();
  });

  it("copies the invite link and says so on the button", async () => {
    const host = fakeHost({ projectStatus: jest.fn(async () => ({ kind: "shared" as const, connected: true })) });
    void runShareProjectDialog(host, "p1");
    await flush();
    clickButton("Copy link");
    await flush();
    expect(host.copyText).toHaveBeenCalledWith("labshelf://join#x");
    expect(document.querySelector(".ls-share-copy")?.textContent).toBe("Copied");
  });

  it("turns link sharing on for a project not shared yet and shows the invite", async () => {
    const host = fakeHost({ shareProject: jest.fn(async () => ({ kind: "shared" as const, invite: "labshelf://join#new" })) });
    void runShareProjectDialog(host, "p1");
    await flush();
    expect(linkField()).toBeNull();
    clickButton("Turn on link sharing");
    await flush();
    expect(host.shareProject).toHaveBeenCalledWith("p1", expect.any(AbortSignal));
    expect(linkField()?.value).toBe("labshelf://join#new");
  });

  it("says a relay is needed when there is none, and keeps link sharing off", async () => {
    const host = fakeHost({ shareProject: jest.fn(async () => ({ kind: "noRelay" as const })) });
    void runShareProjectDialog(host, "p1");
    await flush();
    clickButton("Turn on link sharing");
    await flush();
    expect(document.body.textContent).toContain("Connect Cloudflare to share");
    expect(linkField()).toBeNull();
  });

  it("aborts the share when the dialog is closed while it runs", async () => {
    let signal!: AbortSignal;
    const host = fakeHost({ shareProject: jest.fn((_id, s) => new Promise(() => { signal = s; })) });
    const done = runShareProjectDialog(host, "p1");
    await flush();
    clickButton("Turn on link sharing");
    await flush();
    clickButton("Close");
    await done;
    expect(signal.aborted).toBe(true);
  });
});

describe("leave dialog", () => {
  it("does not leave when the confirmation is dismissed", async () => {
    const host = fakeHost();
    const done = runLeaveProjectDialog(host, "p1");
    await tick();
    clickButton("Cancel");
    await done;
    expect(host.leaveProject).not.toHaveBeenCalled();
  });
});

describe("invite by email", () => {
  const contacts: ContactView[] = [{ name: "Alice", email: "alice@example.org", fingerprint: "f1" }, { name: "Albert", fingerprint: "f2" }];
  const emailInput = (): HTMLInputElement | null => document.querySelector<HTMLInputElement>('input[type="email"]');
  const typeEmail = (text: string): void => {
    const input = emailInput()!;
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const options = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(".ls-combobox-option")];
  const status = (): string => document.querySelector(".ls-share-status-line")?.textContent ?? "";
  const shared = { projectStatus: jest.fn(async () => ({ kind: "shared" as const, connected: true })) };

  it("suggests only the contacts with an email, sends to the picked one and confirms naming the email", async () => {
    const host = fakeHost({ ...shared, contacts: jest.fn(async () => contacts), inviteByEmail: jest.fn(async () => ({ sent: "direct" as const })) });
    void runShareProjectDialog(host, "p1");
    await flush();
    typeEmail("al");
    expect(options().map((o) => o.textContent)).toEqual(["Alicealice@example.org"]);
    options()[0]!.click();
    expect(emailInput()!.value).toBe("alice@example.org");
    clickButton("Invite");
    await flush();
    expect(host.inviteByEmail).toHaveBeenCalledWith("p1", "alice@example.org");
    expect(status()).toBe("Sent the invitation to alice@example.org.");
    expect(emailInput()!.value).toBe("");
  });

  it("shares the project first when it is not shared yet", async () => {
    const host = fakeHost({
      shareProject: jest.fn(async () => ({ kind: "shared" as const, invite: "labshelf://join#new" })),
      inviteByEmail: jest.fn(async () => ({ sent: "directory" as const })),
    });
    void runShareProjectDialog(host, "p1");
    await flush();
    typeEmail("bob@example.org");
    clickButton("Invite");
    await flush();
    expect(host.shareProject).toHaveBeenCalled();
    expect(host.inviteByEmail).toHaveBeenCalledWith("p1", "bob@example.org");
    expect(status()).toContain("through the directory");
  });

  it("shows the host's message on the fallback beside the invite link", async () => {
    const message = "No LabShelf invitations for this email; copy the invite link instead";
    const host = fakeHost({ ...shared, inviteByEmail: jest.fn(async () => ({ fallback: "link" as const, link: "labshelf://join#y", message })) });
    void runShareProjectDialog(host, "p1");
    await flush();
    typeEmail("bob@example.org");
    clickButton("Invite");
    await flush();
    expect(status()).toContain(message);
    expect(linkField()?.value).toBe("labshelf://join#x");
  });

  it("refuses what is not an email and sends nothing", async () => {
    const host = fakeHost({ ...shared, contacts: jest.fn(async () => { throw new Error("no store"); }) });
    void runShareProjectDialog(host, "p1");
    await flush();
    typeEmail("al");
    expect(options()).toEqual([]);
    clickButton("Invite");
    await flush();
    expect(status()).toContain("is not an email address");
    expect(host.inviteByEmail).not.toHaveBeenCalled();
  });
});

describe("createProjectShareMenuEntries", () => {
  const labels = (host: ReturnType<typeof fakeHost>, shared: boolean): string[] =>
    createProjectShareMenuEntries(host, { id: "p1", shared }).flatMap((e) => (e === "separator" ? [] : [e.label]));

  it("is empty when the host offers no project sharing", () => {
    const host = fakeHost({ offers: jest.fn(() => ({ projects: false, links: true })) });
    expect(createProjectShareMenuEntries(host, { id: "p1", shared: false })).toEqual([]);
  });

  it("offers Share…, Copy Invite Link and Stop Sharing for a shared project, and Share Project… otherwise", () => {
    expect(labels(fakeHost(), true)).toEqual(["Share…", "Copy Invite Link", "Stop Sharing on This Device…"]);
    expect(labels(fakeHost(), false)).toEqual(["Share Project…"]);
  });

  it("opens the share dialog with the email field from Share…", async () => {
    const host = fakeHost({ projectStatus: jest.fn(async () => ({ kind: "shared" as const, connected: true })) });
    const entry = createProjectShareMenuEntries(host, { id: "p1", shared: true }).find((e) => e !== "separator" && e.label === "Share…");
    if (!entry || entry === "separator") throw new Error("no entry");
    entry.onSelect();
    await flush();
    expect(document.querySelector('input[type="email"]')).not.toBeNull();
  });
});
