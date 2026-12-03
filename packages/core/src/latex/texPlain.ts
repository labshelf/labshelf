// Reads short TeX (inline math, a title's formula) as one line of plain text with Unicode symbols.

const TEX_SYMBOLS: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ",
  pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω", Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ",
  Pi: "Π", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω", cdot: "·", times: "×", pm: "±", le: "≤", leq: "≤", ge: "≥", geq: "≥", neq: "≠", ne: "≠",
  approx: "≈", sim: "~", infty: "∞", sum: "Σ", prod: "Π", int: "∫", partial: "∂", nabla: "∇", to: "→", rightarrow: "→", leftarrow: "←", in: "∈",
  ldots: "…", cdots: "…", quad: " ", qquad: " ", left: "", right: "",
};

/** Reads TeX as plain text for a one-line preview: common commands become symbols and grouping braces are dropped. */
export function formatTexPlain(tex: string): string {
  let text = tex.replace(/\\(?:operatorname|mathrm|mathbf|mathit|mathcal|mathbb|text|textbf|textit)\s*\{([^{}]*)\}/g, "$1");
  for (let i = 0; i < 3; i += 1) {
    text = text.replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "($1)/($2)").replace(/\\sqrt\s*\{([^{}]*)\}/g, (_, inner: string) => /^\w+$/.test(inner) ? `√${inner}` : `√(${inner})`);
  }
  text = text.replace(/\\([a-zA-Z]+)/g, (_, name: string) => TEX_SYMBOLS[name] ?? name).replace(/\\[,;:! ]/g, " ").replace(/[{}]/g, "");
  return text.replace(/\s+/g, " ").trim();
}
