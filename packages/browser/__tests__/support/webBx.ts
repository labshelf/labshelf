// Gives a jsdom test file what platform/bx.web.ts reads from the page: an IndexedDB, a BroadcastChannel, structuredClone and the
// app root as the page's base URL. A test file mocks platform/bx with the actual platform/bx.web module (jest.mock with a factory
// returning jest.requireActual of bx.web) and calls installWebGlobals() once, in beforeAll, before it loads the module under test.
import "fake-indexeddb/auto";
import { BroadcastChannel as NodeBroadcastChannel } from "node:worker_threads";
import { deserialize, serialize } from "node:v8";

export const APP_ROOT = "https://labshelf.test/app/";

/** Points the page's base URL at the app root and fills in what jsdom lacks. */
export function installWebGlobals(appRoot: string = APP_ROOT): void {
  const holder = globalThis as Record<string, unknown>;
  if (holder["BroadcastChannel"] === undefined) holder["BroadcastChannel"] = NodeBroadcastChannel;
  if (holder["structuredClone"] === undefined) holder["structuredClone"] = (value: unknown): unknown => deserialize(serialize(value));
  document.head.querySelector("base")?.remove();
  const base = document.createElement("base");
  base.href = appRoot;
  document.head.appendChild(base);
}

/** Resolves once `condition` holds, polling every 10 ms. */
export async function waitFor(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for the condition");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
