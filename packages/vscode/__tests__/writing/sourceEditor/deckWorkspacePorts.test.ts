/// <reference lib="dom" />
// The talk workspace's ports in the VS Code webview: the mode and the open panels (notes, Properties) are kept in the webview's state, per file.
import type { DeckWorkspacePorts } from "@labshelf/core/deckWorkspace";
import { mountWorkspaceInWebview } from "../../../src/writing/sourceEditor/webview/deckWorkspacePorts";

jest.mock("@labshelf/core/deckWorkspace", () => ({ mountDeckWorkspace: jest.fn((_root: unknown, ports: unknown) => ({ ports })) }));

async function portsWith(initial: unknown): Promise<{ ports: DeckWorkspacePorts; state: () => unknown }> {
  let saved = initial;
  const mounted = await mountWorkspaceInWebview({
    root: {} as never, card: {} as never, path: "/proj/talk/main.tex", editing: {} as never, flush: async () => undefined,
    subscribe: (() => () => undefined) as never, ports: { request: async () => ({}), runAction: jest.fn() } as never,
    builds: {} as never, state: { getState: () => saved, setState: (next: unknown) => { saved = next; } },
  });
  return { ports: (mounted as unknown as { ports: DeckWorkspacePorts }).ports, state: () => saved };
}

describe("the workspace's kept views in the webview state", () => {
  it("keeps the mode", async () => {
    const { ports, state } = await portsWith(undefined);
    expect(ports.mode.read()).toBeUndefined();
    ports.mode.write("code");
    expect(ports.mode.read()).toBe("code");
    expect(state()).toEqual({ deckMode: "code" });
  });

  it("keeps both open panels beside the mode", async () => {
    const { ports, state } = await portsWith({ deckMode: "split" });
    expect(ports.panels?.read()).toBeUndefined();
    ports.panels!.write({ notes: true, props: false });
    expect(ports.panels!.read()).toEqual({ notes: true, props: false });
    ports.panels!.write({ notes: false, props: true });
    expect(ports.panels!.read()).toEqual({ notes: false, props: true });
    expect(state()).toEqual({ deckMode: "split", deckPanels: { notes: false, props: true } });
  });

  it("reads only the boolean panels of a stored value", async () => {
    const { ports } = await portsWith({ deckPanels: { notes: "yes", props: true } });
    expect(ports.panels!.read()).toEqual({ props: true });
  });
});
