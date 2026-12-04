/** The one LaTeX text escape: plain text written into LaTeX so every special character prints as typed. */

const LATEX_TEXT_ESCAPES: Record<string, string> = {
  "\\": String.raw`\textbackslash{}`, "{": String.raw`\{`, "}": String.raw`\}`, "$": String.raw`\$`, "&": String.raw`\&`,
  "#": String.raw`\#`, "_": String.raw`\_`, "%": String.raw`\%`, "~": String.raw`\textasciitilde{}`, "^": String.raw`\textasciicircum{}`,
};

/** Text that LaTeX prints as written: $ & % # _ { } ~ ^ \ each escaped once ($ is never math), and each line break a space, since a blank line would end a paragraph. */
export function escapeLatexText(text: string): string {
  return text.replace(/[\\{}$&#_%~^]/g, (character) => LATEX_TEXT_ESCAPES[character]!).replace(/\r\n|\r|\n/g, " ");
}
