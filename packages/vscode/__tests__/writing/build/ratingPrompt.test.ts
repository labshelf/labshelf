// Tests the one-time review prompt: when it appears, that it never returns, and which marketplace its button opens.
import * as vscode from "vscode";

import { countSuccessfulBuild, reviewUrl, type RatingPromptHost } from "../../../src/writing/build/ratingPrompt";

const MESSAGE = "Enjoying LabShelf? A short review helps other researchers find free, decentralized software like it.";

function memento(): vscode.Memento {
  const values = new Map<string, unknown>();
  return {
    keys: () => [...values.keys()],
    get: <T>(key: string, fallback?: T) => (values.has(key) ? values.get(key) as T : fallback),
    update: async (key: string, value: unknown) => { values.set(key, value); },
  } as vscode.Memento;
}

function setup(uriScheme = "vscode", choice: string | undefined | null = "Leave a Review") {
  const state = memento();
  const show = jest.fn(async (..._args: unknown[]): Promise<string | undefined> => choice ?? undefined);
  const openExternal = jest.fn(async (_uri: vscode.Uri) => true);
  let day = 0;
  const host = { env: { uriScheme, openExternal }, window: { showInformationMessage: show }, today: () => `2026-12-${String(10 + day).padStart(2, "0")}` } as unknown as RatingPromptHost;
  // One successful build on each of the next `days` days.
  const build = async (days = 1) => { for (let i = 0; i < days; i++) { day++; await countSuccessfulBuild(state, host); } };
  const buildToday = async (times: number) => { for (let i = 0; i < times; i++) { await countSuccessfulBuild(state, host); } };
  return { state, show, openExternal, build, buildToday };
}

describe("countSuccessfulBuild", () => {
  it("shows nothing before the third day with a build", async () => {
    const { show, build } = setup();
    await build(2);
    expect(show).not.toHaveBeenCalled();
  });

  it("counts many builds on one day as one day", async () => {
    const { show, build, buildToday } = setup();
    await build(2);
    await buildToday(20);
    expect(show).not.toHaveBeenCalled();
  });

  it("shows the message with one button on the third day", async () => {
    const { show, build } = setup();
    await build(3);
    expect(show).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledWith(MESSAGE, "Leave a Review");
  });

  it("never shows again after the button was clicked", async () => {
    const { show, build } = setup();
    await build(8);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("never shows again after the message was dismissed", async () => {
    const { show, openExternal, build } = setup("vscode", null);
    await build(3);
    await build(10);
    expect(show).toHaveBeenCalledTimes(1);
    expect(openExternal).not.toHaveBeenCalled();
  });

  it("marks the prompt shown before the message resolves", async () => {
    const { state, show, build } = setup();
    show.mockImplementationOnce(async () => {
      expect(state.get("labshelf.ratingPrompt.shown")).toBe(true);
      return undefined;
    });
    await build(3);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("opens the Marketplace reviews in VS Code", async () => {
    const { openExternal, build } = setup("vscode");
    await build(3);
    // The Uri mock's toString drops the query and fragment, so they are checked apart.
    const opened = openExternal.mock.calls[0]?.[0];
    expect(opened).toMatchObject({ authority: "marketplace.visualstudio.com", path: "/items", query: "?itemName=LabShelf.labshelf&ssr=false", fragment: "#review-details" });
    expect(reviewUrl("vscode")).toBe("https://marketplace.visualstudio.com/items?itemName=LabShelf.labshelf&ssr=false#review-details");
    expect(reviewUrl("vscode-insiders")).toBe(reviewUrl("vscode"));
  });

  it("opens the Open VSX reviews in Cursor", async () => {
    const { openExternal, build } = setup("cursor");
    await build(3);
    expect(openExternal.mock.calls[0]?.[0].toString()).toBe("https://open-vsx.org/extension/LabShelf/labshelf/reviews");
  });
});
