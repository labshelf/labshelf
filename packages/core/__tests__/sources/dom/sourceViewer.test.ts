/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Pins the source viewer's files and states: opening files, answers that arrive late, source HTML kept as text, the outline marks and a 50,000-file list.
import { LEAN, SOURCE, mountViewer, press } from "./viewerHarness";

let h: ReturnType<typeof mountViewer>;
beforeEach(() => { h = mountViewer(); });
afterEach(() => { h.viewer.dispose(); document.body.innerHTML = ""; });

it("announces itself and opens the start path", () => {
  expect(h.sent).toEqual([{ type: "ready" }]);
  expect(h.query(".sv-state").textContent).toContain("Getting the files of this commit…");
  h.source({ startPath: "PFR/Main.lean" });
  expect(h.last("file.read").path).toBe("PFR/Main.lean");
  h.answer(LEAN);
  expect(h.code().state.doc.toString()).toBe(LEAN);
  expect(h.code().state.readOnly).toBe(true);
  expect(h.query(".sv-head").textContent).toContain("Pinned at abc1234");
});

it("ignores the answer of a file that was left", () => {
  h.source({ startPath: "PFR/Main.lean" });
  const first = h.last("file.read");
  h.row("a.bin").click();
  h.receive({ type: "file.content", requestId: first.requestId, path: first.path, content: { status: "text", text: "late" } });
  expect(h.query(".sv-file").textContent).toBe("Loading the file…");
  h.answer("now");
  expect(h.code().state.doc.toString()).toBe("now");
});

it("opens folders and files from the keyboard", () => {
  h.source();
  const tree = h.query("[role=tree]");
  expect(tree.textContent).not.toContain("Main.lean");
  press(tree, "Home"); press(tree, "ArrowDown"); press(tree, "ArrowRight");
  expect(h.row("PFR").getAttribute("aria-expanded")).toBe("true");
  press(tree, "ArrowDown"); press(tree, "Enter");
  expect(h.last("file.read").path).toBe("PFR/Main.lean");
});

it("keeps the open file when the same source is sent again", () => {
  h.source({ startPath: "PFR/Main.lean" });
  h.answer(LEAN);
  const view = h.code();
  h.source({ startPath: "PFR/Main.lean" });
  expect(h.all("file.read")).toHaveLength(1);
  expect(h.code()).toBe(view);
});

it("answers a request the host would refuse, instead of waiting for ever", () => {
  h.source({ files: [{ path: "../up.lean", bytes: 1 }], startPath: "../up.lean" });
  expect(h.all("file.read")).toHaveLength(0);
  expect(h.query(".sv-state").textContent).toContain("cannot use this file's name");
});

it.each([
  [{ status: "binary" } as const, "not text"], [{ status: "too-large" } as const, "too large"], [{ status: "missing" } as const, "not in the pinned version"],
  [{ status: "failed", code: "failed", error: "Disk error" } as const, "Disk error."],
])("says in words that a file is %j", (content, words) => {
  h.source({ startPath: "a.bin" });
  const { requestId, path } = h.last("file.read");
  h.receive({ type: "file.content", requestId, path, content });
  expect(h.query(".sv-state").textContent).toContain(words);
  expect(h.query<HTMLButtonElement>(".sv-add-note").disabled).toBe(true);
});

it("says a gone commit is gone, that the notes are kept, and fetches again", () => {
  h.source({ files: [], unavailable: { code: "commit-gone", error: "x" } });
  expect(h.query(".sv-state").textContent).toMatch(/origin no longer has this commit.*notes are kept/);
  h.query(".sv-state button").click();
  h.receive({ type: "failed", requestId: h.last("snapshot.fetch").requestId, error: "No connection." });
  expect(h.query(".sv-state").textContent).toContain("No connection.");
  expect(h.query<HTMLButtonElement>(".sv-state button").disabled).toBe(false);
});

it("marks unproved declarations in words and goes to one", () => {
  h.source({ startPath: "PFR/Main.lean" });
  h.answer(LEAN);
  h.query("[data-tab=outline]").click();
  expect(h.row("foo").querySelector(".sv-mark")?.textContent).toBe("sorry");
  expect(h.row("bar").querySelector(".sv-mark")?.textContent).toBe("axiom");
  h.row("foo").click();
  expect(h.query(".sv-lines").textContent).toContain("Lines 3–");
});

it("keeps HTML in code and in rendered Markdown as text, and loads nothing", () => {
  const hostile = '<img src=x onerror="window.hacked=1"><script>window.hacked=1</script>';
  h.source({ startPath: "PFR/Main.lean" });
  h.answer(hostile);
  expect(h.query(".sv-file").querySelector("img, script")).toBeNull();
  h.row("docs").click(); h.row("guide.md").click();
  h.answer(`# Guide\n\n${hostile}\n\n![plot](https://evil.example/p.png) [bad](javascript:alert) [site](https://example.org/a)\n`);
  const rendered = h.query(".sv-rendered");
  expect(rendered.querySelector("h1")?.textContent).toBe("Guide");
  expect(rendered.querySelector("img, script, [onerror]")).toBeNull();
  expect(rendered.textContent).toContain("onerror");
  expect(rendered.textContent).toContain("[Image: plot]");
  expect([...rendered.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["https://example.org/a"]);
  rendered.querySelector("a")!.click();
  expect(h.last("link.open").url).toBe("https://example.org/a");
  h.query("[data-tab=source]").click();
  expect(h.code().state.doc.toString()).toContain("# Guide");
});

it("bounds the list of 50,000 files, filters it and says when it is cut", () => {
  const files = Array.from({ length: 50_000 }, (_, i) => ({ path: `f${i}.lean`, bytes: 1 }));
  h.source({ files, truncated: true });
  expect(h.root.querySelectorAll(".sv-row").length).toBeLessThan(100);
  expect(h.query(".sv-pane-status").textContent).toMatch(/50,000 files.*more files/);
  const input = h.query<HTMLInputElement>(".sv-filter input");
  input.value = "F49999"; input.dispatchEvent(new Event("input"));
  expect(h.root.querySelectorAll(".sv-row")).toHaveLength(1);
  input.value = ""; input.dispatchEvent(new Event("input"));
  press(h.query("[role=tree]"), "End");
  expect(h.row("f49999.lean").classList.contains("active")).toBe(true);
  expect(h.root.querySelectorAll(".sv-row").length).toBeLessThan(100);
});

it("draws only part of a 2 MB file", () => {
  h.source({ startPath: "PFR/Main.lean" });
  h.answer("theorem foo : 1 = 1 := rfl\n".repeat(78_000));
  expect(h.code().state.doc.lines).toBe(78_001);
  expect(h.root.querySelectorAll(".cm-line").length).toBeLessThan(2000);
});

it("keeps what a narrow head hides in a menu, and names the buttons of the side panes", () => {
  h.source();
  expect([...h.root.querySelectorAll(".sv-pane-label")].map((label) => label.textContent)).toEqual(["Files", "Notes"]);
  const choose = (label: string): void => {
    h.query(".sv-head-more").click();
    const item = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((el) => el.textContent?.includes(label));
    if (!item) throw new Error(`No menu item ${label}`);
    item.click();
  };
  choose("Open v0.9");
  expect(h.last("version.open").id).toBe("s0");
  choose("Open the origin");
  expect(h.last("link.open").url).toBe("https://example.org/pfr");
  choose("Bring notes from v0.9");
  expect(h.last("bring.plan").fromId).toBe("s0");
  h.source({ source: { ...SOURCE, otherVersions: [], origin: undefined } });
  expect(h.query(".sv-head-more").hidden).toBe(true);
});

it("checks for updates only when the source can be updated, and opens other versions", () => {
  h.source();
  h.query(".sv-check").click();
  h.receive({ type: "update.result", requestId: h.last("update.check").requestId, changed: true, commit: "fff9999000", tag: "v2" });
  expect(h.query(".sv-head-status").textContent).toContain("v2, fff9999");
  h.query(".sv-versions .sv-link").click();
  expect(h.last("version.open").id).toBe("s0");
  h.source({ source: { ...SOURCE, updatable: false } });
  expect(h.query(".sv-check").hidden).toBe(true);
});
