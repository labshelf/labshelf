// The one lite DOM adaptor MathJax runs on in core, registered as MathJax's document handler once for every converter, and the error rule they share.
import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js";

export const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);

/** Throws `error` as an Error: MathJax throws a TexError, which is not one, and callers would print "[object Object]". */
export function rethrowMathError(error: unknown): never {
  if (error instanceof Error) throw error;
  const message = (error as { message?: unknown } | null)?.message;
  throw new Error(typeof message === "string" ? message : String(error));
}
