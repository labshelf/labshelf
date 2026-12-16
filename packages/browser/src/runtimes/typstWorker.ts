// The worker the page's Typst compiler runs in, so a compile never blocks the page. One message {id, input} gets one answer {id, result} or {id, error}.
import type { BrowserCompileInput, BrowserCompileResult } from "./compileTypes.js";

export interface TypstRequest { id: number; input: BrowserCompileInput }
export interface TypstReply { id: number; result?: BrowserCompileResult; error?: string }

// PLATFORM: typst.ts's wasm builds its placeholder callbacks from source text (`new Function("return 0")`), which the app's CSP refuses. These are all
// the texts it holds; any other one gives a function that fails when called, so no text is ever evaluated here.
const PLACEHOLDERS: Record<string, (value?: unknown) => unknown> = { "return 0": () => 0, "return true": () => true, "return path": (path) => path };

function replaceFunctionConstructor(): void {
  const create = function (...text: string[]): (value?: unknown) => unknown {
    const body = text[text.length - 1] ?? "";
    return PLACEHOLDERS[body] ?? (() => { throw new Error(`The Typst compiler called a placeholder: ${body}`); });
  };
  // `instanceof Function` keeps its meaning.
  create.prototype = Function.prototype;
  Object.defineProperty(globalThis, "Function", { value: create, configurable: true, writable: true });
}

replaceFunctionConstructor();
// Loaded after the replacement, since typst.ts asks for a function as it loads.
const compiler = import("./typst.js");

const scope = globalThis as unknown as { onmessage: (event: MessageEvent<TypstRequest>) => void; postMessage(reply: TypstReply): void };
scope.onmessage = ({ data: { id, input } }) => {
  compiler.then(({ compileTypst }) => compileTypst(input)).then(
    (result) => scope.postMessage({ id, result }),
    (error: unknown) => scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) }),
  );
};
