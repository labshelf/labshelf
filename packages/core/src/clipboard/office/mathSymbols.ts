/** Unicode math characters as LaTeX math source, for the text runs and the operator, accent and delimiter characters of Word equations. */

const SYMBOLS: Readonly<Record<string, string>> = {
  α: "\\alpha", β: "\\beta", γ: "\\gamma", δ: "\\delta", ε: "\\varepsilon", ϵ: "\\epsilon", ζ: "\\zeta", η: "\\eta", θ: "\\theta", ϑ: "\\vartheta",
  ι: "\\iota", κ: "\\kappa", λ: "\\lambda", μ: "\\mu", ν: "\\nu", ξ: "\\xi", ο: "o", π: "\\pi", ϖ: "\\varpi", ρ: "\\rho", ϱ: "\\varrho",
  σ: "\\sigma", ς: "\\varsigma", τ: "\\tau", υ: "\\upsilon", φ: "\\varphi", ϕ: "\\phi", χ: "\\chi", ψ: "\\psi", ω: "\\omega",
  Γ: "\\Gamma", Δ: "\\Delta", Θ: "\\Theta", Λ: "\\Lambda", Ξ: "\\Xi", Π: "\\Pi", Σ: "\\Sigma", Υ: "\\Upsilon", Φ: "\\Phi", Ψ: "\\Psi", Ω: "\\Omega",
  Α: "A", Β: "B", Ε: "E", Ζ: "Z", Η: "H", Ι: "I", Κ: "K", Μ: "M", Ν: "N", Ο: "O", Ρ: "P", Τ: "T", Χ: "X",
  "∞": "\\infty", "≤": "\\le", "≥": "\\ge", "≠": "\\ne", "±": "\\pm", "∓": "\\mp", "×": "\\times", "·": "\\cdot", "⋅": "\\cdot", "÷": "\\div",
  "→": "\\to", "←": "\\leftarrow", "↔": "\\leftrightarrow", "⇒": "\\Rightarrow", "⇐": "\\Leftarrow", "⇔": "\\Leftrightarrow", "↦": "\\mapsto",
  "↑": "\\uparrow", "↓": "\\downarrow", "∈": "\\in", "∉": "\\notin", "∋": "\\ni", "⊂": "\\subset", "⊃": "\\supset", "⊆": "\\subseteq",
  "⊇": "\\supseteq", "∪": "\\cup", "∩": "\\cap", "∅": "\\emptyset", "∀": "\\forall", "∃": "\\exists", "∄": "\\nexists", "¬": "\\neg",
  "∧": "\\wedge", "∨": "\\vee", "∂": "\\partial", "∇": "\\nabla", "≈": "\\approx", "≡": "\\equiv", "∼": "\\sim", "≃": "\\simeq", "≅": "\\cong",
  "∝": "\\propto", "⋯": "\\cdots", "…": "\\ldots", "⋮": "\\vdots", "⋱": "\\ddots", "′": "'", "″": "''", "‴": "'''", "∗": "\\ast", "∘": "\\circ",
  "°": "^{\\circ}", "ℏ": "\\hbar", "ℓ": "\\ell", "ℝ": "\\mathbb{R}", "ℕ": "\\mathbb{N}", "ℤ": "\\mathbb{Z}", "ℚ": "\\mathbb{Q}", "ℂ": "\\mathbb{C}",
  "⊗": "\\otimes", "⊕": "\\oplus", "⊙": "\\odot", "⟨": "\\langle", "⟩": "\\rangle", "≪": "\\ll", "≫": "\\gg", "∣": "\\mid", "∥": "\\parallel",
  "⊥": "\\perp", "∠": "\\angle", "√": "\\surd", "−": "-", "–": "-", "∖": "\\setminus", "≺": "\\prec", "≻": "\\succ", "≔": "\\coloneqq",
  "∑": "\\sum", "∏": "\\prod", "∐": "\\coprod", "∫": "\\int", "∬": "\\iint", "∭": "\\iiint", "∮": "\\oint", "⋃": "\\bigcup", "⋂": "\\bigcap",
  "ℑ": "\\Im", "ℜ": "\\Re", "℘": "\\wp", "ℵ": "\\aleph", "†": "\\dagger", "‡": "\\ddagger", "⋆": "\\star", "□": "\\square", "∎": "\\blacksquare",
  "{": "\\{", "}": "\\}", "#": "\\#", "%": "\\%", "&": "\\&", "_": "\\_", "$": "\\$", "\\": "\\backslash", "~": "\\sim", "^": "\\hat{}",
  "⁡": "", "⁢": "", "⁣": "", "⁤": "", "​": "",
};

const NARY: Readonly<Record<string, string>> = {
  "∑": "\\sum", "∏": "\\prod", "∐": "\\coprod", "∫": "\\int", "∬": "\\iint", "∭": "\\iiint", "∮": "\\oint", "∯": "\\oiint", "∰": "\\oiiint",
  "⋃": "\\bigcup", "⋂": "\\bigcap", "⋁": "\\bigvee", "⋀": "\\bigwedge", "⨁": "\\bigoplus", "⨂": "\\bigotimes", "⨀": "\\bigodot", "⨄": "\\biguplus",
};

const ACCENTS: Readonly<Record<string, string>> = {
  "̂": "\\hat", "^": "\\hat", "ˆ": "\\hat", "̄": "\\bar", "̅": "\\bar", "¯": "\\bar", "̃": "\\tilde", "~": "\\tilde", "˜": "\\tilde",
  "̇": "\\dot", "˙": "\\dot", "̈": "\\ddot", "¨": "\\ddot", "⃗": "\\vec", "→": "\\vec", "́": "\\acute", "̀": "\\grave",
  "̌": "\\check", "̆": "\\breve", "⃖": "\\overleftarrow", "⃡": "\\overleftrightarrow", "⃛": "\\dddot",
};

const DELIMITERS: Readonly<Record<string, string>> = {
  "(": "(", ")": ")", "[": "[", "]": "]", "{": "\\{", "}": "\\}", "|": "|", "‖": "\\|", "⟨": "\\langle", "⟩": "\\rangle", "〈": "\\langle", "〉": "\\rangle",
  "⌊": "\\lfloor", "⌋": "\\rfloor", "⌈": "\\lceil", "⌉": "\\rceil", "/": "/", "": ".",
};

/** Function names LaTeX typesets upright with a command of their own. */
export const FUNCTION_NAMES: ReadonlySet<string> = new Set("sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh coth exp ln lg log lim liminf limsup max min sup inf det dim ker deg arg gcd hom Pr".split(" "));

// A character of the Mathematical Alphanumeric Symbols block (italic x, bold A) as its plain letter or digit.
function plainLetter(char: string): string | undefined {
  const code = char.codePointAt(0)!;
  if (char === "ℎ") { return "h"; }
  if (code >= 0x1d400 && code <= 0x1d7ff) {
    const plain = char.normalize("NFKC");
    return plain !== char ? plain : undefined;
  }
  return undefined;
}

/** Joins LaTeX math pieces, with a space where a command name would otherwise run into a following letter. */
export function joinTex(parts: readonly string[]): string {
  let out = "";
  for (const part of parts) {
    if (part === "") { continue; }
    out += /\\[A-Za-z]+$/.test(out) && /^[A-Za-z]/.test(part) ? ` ${part}` : part;
  }
  return out;
}

/** The LaTeX math source of a text run's characters: spaces dropped, `&` kept as an alignment mark when `keepAmpersand` (equation arrays). */
export function mathText(text: string, keepAmpersand = false): string {
  const parts: string[] = [];
  for (const char of text) {
    if (/\s/.test(char)) { continue; }
    if (keepAmpersand && char === "&") { parts.push("&"); continue; }
    parts.push(SYMBOLS[char] ?? plainLetter(char) ?? char);
  }
  return joinTex(parts);
}

/** The LaTeX operator for an n-ary character (∑, ∫ …); unknown characters become their math text. */
export function naryOperator(char: string): string {
  return NARY[char] ?? mathText(char);
}

/** The LaTeX accent command for an accent character, `\hat` when unknown. */
export function accentCommand(char: string): string {
  return ACCENTS[char] ?? "\\hat";
}

/** The LaTeX delimiter for a `\left`/`\right` character; an empty character is the invisible `.`. */
export function delimiter(char: string): string {
  return DELIMITERS[char] ?? mathText(char);
}
