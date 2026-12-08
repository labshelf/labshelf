/** Converts TeX to a MathML string with MathJax's TeX input, for a clipboard that carries an equation Word turns into a native one. */
import { STATE } from "mathjax-full/js/core/MathItem.js";
import type { MmlNode } from "mathjax-full/js/core/MmlTree/MmlNode.js";
import { SerializedMmlVisitor } from "mathjax-full/js/core/MmlTree/SerializedMmlVisitor.js";
import { TeX } from "mathjax-full/js/input/tex.js";
import { AllPackages } from "mathjax-full/js/input/tex/AllPackages.js";
import { mathjax } from "mathjax-full/js/mathjax.js";

import { rethrowMathError } from "./mathAdaptor.js";

// `autoload` and `require` fetch extensions at run time, which a bundled host cannot do; `noerrors` would hide parse errors;
// `bussproofs` measures boxes with an output jax, which this conversion has none of.
const PACKAGES = AllPackages.filter((name) => !["autoload", "require", "noerrors", "bussproofs"].includes(name));

let cached: { input: TeX<unknown, unknown, unknown>; document: ReturnType<typeof mathjax.document> } | undefined;
const visitor = new SerializedMmlVisitor();

/** @returns the `<math>` element for `tex`, with `display="block"` for display math; throws the TeX error when the input does not parse. */
export function texToMathml(tex: string, display: boolean): string {
  if (!cached) {
    const input = new TeX({ packages: PACKAGES, formatError: (_jax: unknown, error: Error) => { throw error; } });
    cached = { input, document: mathjax.document("", { InputJax: input }) };
  }
  // TRAP: the input remembers every \label it parsed, so converting the same labelled equation again failed as "multiply defined".
  cached.input.reset();
  try {
    return visitor.visitTree(cached.document.convert(tex, { display, end: STATE.CONVERT }) as MmlNode);
  } catch (error) {
    return rethrowMathError(error);
  }
}
