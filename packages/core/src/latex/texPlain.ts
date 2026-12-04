// Reads short TeX (inline math, a title's formula) as one line of plain text with Unicode symbols.

const TEX_SYMBOLS: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ",
  pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω", Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ",
  Pi: "Π", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω", cdot: "·", times: "×", pm: "±", le: "≤", leq: "≤", ge: "≥", geq: "≥", neq: "≠", ne: "≠",
  approx: "≈", sim: "~", infty: "∞", sum: "Σ", prod: "Π", int: "∫", partial: "∂", nabla: "∇", to: "→", rightarrow: "→", leftarrow: "←", in: "∈",
  ldots: "…", cdots: "…", quad: " ", qquad: " ", left: "", right: "",
};

const ACCENTS: Record<string, string> = { ddot: "\u0308", dot: "\u0307", hat: "\u0302", bar: "\u0304", vec: "\u20d7", tilde: "\u0303" };

/** Reads TeX as plain text for a one-line preview: common commands become symbols and grouping braces are dropped. */
export function formatTexPlain(tex: string): string {
  let text = tex.replace(/\\(?:operatorname|mathrm|mathbf|mathit|mathcal|mathbb|text|textbf|textit)\s*\{([^{}]*)\}/g, "$1");
  for (let i = 0; i < 3; i += 1) {
    text = text.replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "($1)/($2)").replace(/\\sqrt\s*\{([^{}]*)\}/g, (_, inner: string) => /^\w+$/.test(inner) ? `√${inner}` : `√(${inner})`);
  }
  // An accent over a symbol is the symbol with a combining mark, so `\ddot{\theta}` reads θ̈, not "ddotθ".
  text = text.replace(/\\(ddot|dot|hat|bar|vec|tilde)\s*(?:\{([^{}]*)\}|(\\[a-zA-Z]+|[A-Za-z]))/g, (_, accent: string, group: string | undefined, single: string | undefined) => `${group ?? single}${ACCENTS[accent]}`);
  text = text.replace(/\\([a-zA-Z]+)/g, (_, name: string) => TEX_SYMBOLS[name] ?? name).replace(/\\[,;:! ]/g, " ").replace(/[{}]/g, "");
  return text.replace(/\s+/g, " ").trim();
}
