// Scripts the tour video's beats on the demo library, and seeds what the demo lacks: a Typst project, a code file in the
// LaTeX project, a template of the user's own and a note on the DPO paper with a Mathematica and a Python cell.
// The takes move like a user: a slow pointer to every visible control, a visible press, typing at a human pace and smooth
// scrolling; every view change is a click on the sidebar or a control. A take calls `mark(0)` before a pure wait (a build, a
// cell run, a download) and `mark(1)` after it, and tour.mjs cuts those stretches out of the master.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { restoreFile } from "./demoState.mjs";
import { silenceNotifications } from "./libraryTakes.mjs";
import { textBox } from "./textGeometry.mjs";
import { hideSidebar, pause, resetLayout, runCommand, webviewFrame } from "./workbench.mjs";

const PROJECT = "projects/llm-reasoning-notes";
const DPO_DIR = "papers/Alignment/rafailov2023direct";
// The paper's own notes file, which the reader's Notes panel shows.
const NOTE = `${DPO_DIR}/notes.qmd`;
const CODE = `${PROJECT}/analysis/vote.py`;
const TYPST = "projects/scaling-laws-brief";
const TEMPLATE = "templates/workshop-short-paper";
const SHOTS = process.env.SHOTS;

/** Saves a screenshot of the step when SHOTS names a folder, to check a take without watching it. */
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };

export const TOUR_SETTINGS = {
  "labshelf.cells.wolframscriptPath": "/Applications/Wolfram.app/Contents/MacOS/wolframscript",
  "labshelf.cells.pythonPath": "/opt/homebrew/bin/python3",
};

const NOTE_TEXT = `::: {#n-01KB0DP0AAF1N0V2023D7RECTX .labshelf-item author="Ana Souza" created="2026-12-01T10:00:00.000Z"}
## The reward DPO never learns

Under a KL constraint, the optimal policy reweights the reference model by the exponentiated reward:

Solving it for the reward gives the implicit reward that DPO trains through the policy alone:

\`\`\`{mathematica}
#| label: reward
Solve[πr[y] == πref[y] Exp[r[y]/β]/Z, r[y], Reals] //
  Simplify[#, πr[y] > 0 && πref[y] > 0 && Z > 0 && β > 0] & // PowerExpand
\`\`\`

So the preference probability is a sigmoid in the log-ratio margin, and β sets how sharp it is:

\`\`\`{python}
#| label: margin
import numpy as np
import matplotlib.pyplot as plt

margin = np.linspace(-10, 10, 400)  # log πθ/πref of the chosen minus the rejected answer
fig, ax = plt.subplots(figsize=(7.2, 3.4))
for beta, color in [(0.1, "#8a8a8a"), (0.5, "#2b6cb0"), (2.0, "#c05621")]:
    ax.plot(margin, 1 / (1 + np.exp(-beta * margin)), color=color, lw=2.2, label=f"β = {beta:g}")
ax.set_xlabel("log-ratio margin, chosen − rejected")
ax.set_ylabel("P(chosen ≻ rejected)")
ax.legend(frameon=False, loc="upper left")
for side in ("top", "right"):
    ax.spines[side].set_visible(False)
fig.tight_layout()
fig
\`\`\`
:::
`;

const CODE_TEXT = `from collections import Counter


def majority_vote(answers):
    """Self-consistency: the most frequent final answer among the sampled chains."""
    counts = Counter(a for a in answers if a is not None)
    answer, votes = counts.most_common(1)[0]
    return answer, votes / len(answers)


def sample_chains(model, prompt, k=40, temperature=0.7):
    return [model.generate(prompt, temperature=temperature) for _ in range(k)]
`;

const TYPST_TEXT = `#set page(paper: "a4", margin: 2.2cm)
#set heading(numbering: "1.")

#align(center, text(16pt, weight: "bold")[Scaling laws, in brief])

= Loss against model size
For a model of $N$ parameters trained to convergence, the test loss falls as a power law,
$ L(N) = (N_c / N)^(alpha_N), quad alpha_N approx 0.076. $

= Compute-optimal training
Parameters and tokens should grow together with the compute budget.
`;

const TEMPLATE_YAML = `schema: 1
id: workshop-short-paper
name: Workshop short paper
description: A four-page workshop paper with an abstract, numbered sections and a natbib bibliography.
category: article
format: latex
engine: pdflatex
main: main.tex
license: MIT
authors: [Ana Souza]
`;

const TEMPLATE_TEX = `\\documentclass[11pt]{article}
\\usepackage[margin=1in]{geometry}
\\usepackage{natbib}
\\title{Title}
\\author{Ana Souza}
\\begin{document}
\\maketitle
\\begin{abstract}
One paragraph.
\\end{abstract}
\\section{Introduction}
\\bibliographystyle{plainnat}
\\bibliography{refs}
\\end{document}
`;

// The LaTeX project's manuscript, larger than the shipped one so the document map and the outline have a structure to show.
// The table and the bar chart are illustrative and say so in their captions.
const MANUSCRIPT_TEXT = String.raw`\documentclass{article}
\usepackage[utf8]{inputenc}
\usepackage{amsmath}
\usepackage{booktabs}
\usepackage{tikz}
\usepackage{hyperref}

\title{Notes on Reasoning in Large Language Models}
\author{Ana Souza}
\date{}

\begin{document}
\maketitle

\begin{abstract}
We collect what is known about eliciting multi-step reasoning
from large language models and how that behaviour is steered
after pre-training. We compare prompting, sampling and
preference-based methods on one sampling budget.
\end{abstract}

\section{Introduction}
Large language models answer many questions in one step, but
problems with several dependent steps still defeat them.
This note asks which inference-time methods help, by how
much, and at what cost in samples.

We focus on three families: prompting the model to show its
work, sampling several answers and voting on them, and
steering the model with preference data after pre-training.

\section{Background}
\subsection{Open foundation models}
Open foundation models such as LLaMA~\cite{touvron2023llama}
and Mistral~\cite{jiang2023mistral} make it possible to study
prompting methods without access to a proprietary system.
Quantised fine-tuning~\cite{dettmers2023qlora} brings them
within reach of a single GPU.

\subsection{Prompting for reasoning}
Chain-of-thought prompting~\cite{wei2022chainofthought} shows
that intermediate steps improve accuracy on arithmetic and
commonsense benchmarks. Sampling several reasoning paths and
voting on the answer~\cite{wang2022selfconsistency} improves
on a single greedy path, and interleaving reasoning with tool
calls~\cite{yao2022react} lets a model act on what it reads.

\section{Method}
\subsection{Sampling and voting}
For a question $q$ we sample $k$ chains of thought at
temperature $T$ and keep the most frequent final answer:
\begin{equation}
  \hat{a} = \arg\max_{a} \sum_{i=1}^{k} \mathbf{1}[a_i = a].
\end{equation}

\subsection{Agreement as confidence}
The share of chains that agree with $\hat{a}$ is a cheap
confidence score that needs no extra model:
\begin{equation}
  c(q) = \frac{1}{k} \sum_{i=1}^{k} \mathbf{1}[a_i = \hat{a}].
\end{equation}

\subsection{Preference tuning}
Preference data can replace an explicit reward
model~\cite{rafailov2023direct}, and written
principles can replace most human harm labels~\cite{bai2022constitutional}.

\section{Experiments}
\subsection{Setup}
We evaluate on GSM8K with $k \in \{1, 5, 10, 40\}$ samples per
question at $T = 0.7$, with the same prompt for every model.

\subsection{Sampling budget}
Table~\ref{tab:budget} lists accuracy as the budget grows.

\begin{table}[t]
  \centering
  \begin{tabular}{lrrrr}
    \toprule
    Model & $k=1$ & $k=5$ & $k=10$ & $k=40$ \\
    \midrule
    LLaMA 13B  & 17.8 & 23.1 & 25.0 & 27.4 \\
    Mistral 7B & 39.2 & 46.0 & 48.3 & 50.1 \\
    LLaMA 65B  & 50.9 & 58.7 & 61.2 & 63.0 \\
    \bottomrule
  \end{tabular}
  \caption{GSM8K accuracy (\%) against the number of samples
  (illustrative numbers).}
  \label{tab:budget}
\end{table}

\section{Results}
Voting helps every model, and most of the gain arrives by
$k = 10$. Figure~\ref{fig:gain} shows the gain over a single
sample for each model.

\begin{figure}[t]
  \centering
  \begin{tikzpicture}[x=1.4cm, y=0.15cm]
    \foreach \x/\g/\lab in {1/9.6/13B, 2/10.9/7B, 3/12.1/65B} {
      \fill[blue!45] (\x-0.3,0) rectangle (\x+0.3,\g);
      \node[below] at (\x,0) {\lab};
      \node[above] at (\x,\g) {+\g};
    }
    \draw (0.4,0) -- (3.6,0);
  \end{tikzpicture}
  \caption{Accuracy gain from $k=1$ to $k=40$ (illustrative).}
  \label{fig:gain}
\end{figure}

\section{Discussion}
Self-consistency trades compute for accuracy without any
training. Preference tuning moves that cost to training time.
The two combine: a tuned model needs fewer samples to agree.

\section{Conclusion}
Sampling and voting is the simplest reliable gain at inference
time; we will next measure how it interacts with preference
tuning on the same budget.

\bibliographystyle{plain}
\bibliography{labshelf,refs}
\end{document}
`;

/** Writes the tour's seeded files and puts back the shipped ones its takes change, so the tour can be recorded again. */
export async function seedTour(library) {
  const put = async (path, text) => {
    await mkdir(join(library, path, ".."), { recursive: true });
    await writeFile(join(library, path), text);
  };
  await put(`${PROJECT}/main.tex`, MANUSCRIPT_TEXT);
  // The preview must not show the shipped manuscript's PDF before the new one builds on camera.
  await rm(join(library, PROJECT, "main.pdf"), { force: true });
  await restoreFile(library, `${DPO_DIR}/metadata.yaml`);
  await put(NOTE, NOTE_TEXT);
  // The first versions of the tour kept this note in the project.
  await rm(join(library, PROJECT, "notes", "dpo-implicit-reward.qmd"), { force: true });
  await put(CODE, CODE_TEXT);
  await rm(join(library, TYPST), { recursive: true, force: true });
  await put(`${TYPST}/labshelf.yaml`, "id: scaling-laws-brief\ntitle: Scaling laws, in brief\nformat: typst\nmain: main.typ\n");
  await put(`${TYPST}/main.typ`, TYPST_TEXT);
  await put(`${TEMPLATE}/template.yaml`, TEMPLATE_YAML);
  await put(`${TEMPLATE}/files/main.tex`, TEMPLATE_TEX);
}

/** Gives the workbench the keys back from a webview (a click on the status bar), then empties the layout. */
async function fresh(page) {
  await page.mouse.click(900, 889);
  await resetLayout(page);
}

/** Hides the Library's confirmation toasts in every LabShelf webview. */
async function hideToasts(page) {
  for (const frame of page.frames()) {
    if (frame.url().startsWith("vscode-webview://")) await frame.evaluate(() => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(".ls-toasts { display: none !important; }");
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }).catch(() => undefined);
  }
}

/** The LabShelf side bar and the list on All papers. */
async function openLibrary(page) {
  await fresh(page);
  await silenceNotifications(page);
  const icon = page.locator('.activitybar [aria-label^="LabShelf"]').first();
  await icon.waitFor({ timeout: 60_000 });
  const showing = (await page.locator(".part.sidebar").isVisible()) && (await icon.evaluate((el) => el.closest("li")?.classList.contains("checked")));
  if (!showing) await icon.click();
  await pause(600);
  const sidebar = await webviewFrame(page, ".tree-row");
  // A project opened in the side bar (the last tour ended in one) hides the Library's rows until it is closed.
  if (!(await sidebar.locator(".tree-row", { hasText: "All papers" }).first().isVisible())) {
    await runCommand(page, "LabShelf: Close Project", { typeDelay: 0 });
    await pause(1500);
    await fresh(page);
  }
  if (!(await sidebar.locator(".tree-row", { hasText: "All papers" }).first().isVisible())) {
    await sidebar.getByText("Library", { exact: true }).first().click();
    await pause(800);
  }
  await runCommand(page, "LabShelf: Open List Tab", { typeDelay: 0 });
  const list = await webviewFrame(page, ".ls-library-search");
  await list.locator(".ls-library-search").fill("");
  await sidebar.locator(".tree-row", { hasText: "All papers" }).first().click();
  await pause(1500);
  await hideToasts(page);
  return { list, sidebar };
}

/** Opens a file of the workspace through Quick Open; `side` opens it in the group to the right. */
async function quickOpen(page, name, { side = false } = {}) {
  await page.keyboard.press("Meta+P");
  await pause(400);
  await page.keyboard.type(name);
  await pause(800);
  await page.keyboard.press(side ? "Meta+Enter" : "Enter");
}

async function reopenWith(page, editorName) {
  await runCommand(page, "View: Reopen Editor With...", { typeDelay: 0 });
  await pause(800);
  await page.keyboard.type(editorName, { delay: 30 });
  await pause(500);
  await page.keyboard.press("Enter");
  await pause(1500);
}

/** Opens main.tex in the LabShelf Editor with its PDF preview built beside it. */
async function openManuscript(page) {
  await fresh(page);
  await hideSidebar(page);
  await silenceNotifications(page);
  await quickOpen(page, "main.tex");
  await page.waitForSelector(".monaco-editor .view-line, iframe.webview", { timeout: 20_000 });
  await pause(2500);
  if (await page.locator(".monaco-editor .view-line").first().isVisible()) await reopenWith(page, "LabShelf Editor");
  const editor = await webviewFrame(page, ".source-editor-toolbar", 30_000);
  await pause(1000);
  await runCommand(page, "LabShelf: Show Preview");
  const preview = await webviewFrame(page, ".rd-preview-cites", 120_000);
  await preview.getByText("Recompile").first().click();
  await waitForBuild(preview);
  await pause(1500);
  return { editor, preview };
}

/** Waits until the preview's citation chip reports a finished build. */
async function waitForBuild(preview, timeout = 120_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (/to fix|cited|citation/i.test(await preview.locator(".rd-preview-cites").first().innerText().catch(() => ""))) return;
    await pause(1000);
  }
}

/** The box, in page coordinates, of `needle` on the first editor line holding `lineText` (the line may wrap). */
async function textInLine(frame, lineText, needle, { last = false } = {}) {
  const box = await frame.evaluate(({ lineText, needle, last }) => {
    const lines = [...document.querySelectorAll(".cm-line")].filter((el) => el.textContent.includes(lineText));
    const line = last ? lines.at(-1) : lines[0];
    if (!line) return null;
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    let text = "";
    const nodes = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) { nodes.push([node, text.length]); text += node.data; }
    const at = text.indexOf(needle);
    if (at < 0) return null;
    const locate = (offset) => { const found = nodes.findLast(([, start]) => start <= offset); return [found[0], offset - found[1]]; };
    const range = document.createRange();
    range.setStart(...locate(at));
    range.setEnd(...locate(at + needle.length - 1));
    const rect = range.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }, { lineText, needle, last });
  if (!box) throw new Error(`"${needle}" is not on the line "${lineText}"`);
  const origin = await (await frame.frameElement()).boundingBox();
  return { ...box, x: box.x + origin.x, y: box.y + origin.y };
}

/** Types at a readable pace. */
const typeSlowly = (page, text, delay = 65) => page.keyboard.type(text, { delay });

// The pace of the takes: a pointer glide, and a short look at a result while the pointer drifts over it.
const GLIDE = 700;

/** Shows the drawn pointer pressed or released. */
const press = (page, down) => page.evaluate((scale) => { const c = document.getElementById("rec-pointer"); if (c) c.style.scale = scale; }, down ? "0.8" : "1");

/** Glides to a point and clicks there with a visible press; `modifiers` are held through the click (Alt opens to the side). */
async function tap(page, pointer, x, y, { ms = GLIDE, modifiers = [] } = {}) {
  await pointer.moveTo(x, y, ms);
  await pause(100);
  for (const key of modifiers) await page.keyboard.down(key);
  await press(page, true);
  await page.mouse.down();
  await pause(100);
  await page.mouse.up();
  await press(page, false);
  for (const key of modifiers) await page.keyboard.up(key);
  await pause(120);
}

async function pointOf(locator, fromLeft) {
  await locator.waitFor({ timeout: 20_000 });
  const box = await locator.boundingBox();
  if (!box) throw new Error(`no box for ${locator}`);
  return { x: fromLeft === undefined ? box.x + box.width / 2 : box.x + fromLeft, y: box.y + box.height / 2 };
}

const tapOn = async (page, pointer, locator, { fromLeft, ...options } = {}) => {
  const at = await pointOf(locator, fromLeft);
  await tap(page, pointer, at.x, at.y, options);
};

const glideTo = async (pointer, locator, ms = GLIDE) => {
  const at = await pointOf(locator);
  await pointer.moveTo(at.x, at.y, ms);
  return at;
};

/** Drifts the pointer gently around a point for about `ms`, so a result on screen never sits frozen. */
async function linger(pointer, x, y, ms = 1000, reach = 14) {
  await pointer.moveTo(x + reach, y + reach / 3, ms / 3);
  await pointer.moveTo(x + reach / 3, y - reach / 2, ms / 3);
  await pointer.moveTo(x, y, ms / 3);
}

/** A slow drag with the press shown, for selections and boxes. */
async function sweep(page, pointer, from, to, ms = 1000) {
  await pointer.moveTo(from.x, from.y, GLIDE);
  await pause(150);
  await press(page, true);
  await page.mouse.down();
  await pointer.moveTo(to.x, to.y, ms);
  await page.mouse.up();
  await press(page, false);
  await pause(200);
}

/** Types like a person: about twelve characters a second, unevenly. */
async function typeHuman(page, text) {
  let i = 0;
  for (const ch of text) {
    await page.keyboard.type(ch);
    await pause(45 + ((i * 37) % 40));
    i += 1;
  }
}

/** Scrolls with the wheel under the pointer, a little at a time, until `where()` puts the target between `top` and `bottom` (page y). */
async function scrollUntil(page, where, { top = 250, bottom = 600, step = 45, direction = 1, max = 400 } = {}) {
  for (let i = 0; i < max; i += 1) {
    const y = await where();
    if (y !== null && y >= top && y <= bottom) return;
    const sign = y === null ? direction : y > bottom ? 1 : -1;
    await page.mouse.wheel(0, sign * step);
    await pause(22);
  }
  throw new Error("scrollUntil: the target never came into view");
}

/** The page y of the first editor line holding `text`, or null while it is not rendered. */
async function lineY(frame, text) {
  const y = await frame.evaluate((text) => {
    const line = [...document.querySelectorAll(".cm-line")].find((el) => el.textContent.includes(text));
    if (!line) return null;
    const rect = line.getBoundingClientRect();
    return rect.y + rect.height / 2;
  }, text);
  if (y === null) return null;
  return y + (await (await frame.frameElement()).boundingBox()).y;
}

const pdfY = async (frame, text) => { const box = await textBox(frame, text); return box ? box.y : null; };

/** Waits for the preview's build to finish: its footer says Compiled and no longer Compiling. */
async function waitCompiled(preview, timeout = 180_000) {
  const deadline = Date.now() + timeout;
  await pause(1500);
  while (Date.now() < deadline) {
    const busy = await preview.getByText(/Compiling/).count();
    const done = await preview.getByText(/Compiled/).count();
    if (!busy && done) return;
    await pause(700);
  }
  throw new Error("the build did not finish");
}

/** Closes an editor tab by its close button, as a user would. */
async function closeTab(page, pointer, title) {
  const tab = page.locator(".tabs-container .tab", { hasText: title }).first();
  await glideTo(pointer, tab);
  await pause(300);
  await tapOn(page, pointer, tab.locator(".tab-actions .action-label").first(), { ms: 500 });
  await pause(500);
}

const activity = (page, name) => page.locator(`.activitybar [aria-label^="${name}"]`).first();
const sidebarRow = (sidebar, text) => sidebar.locator(".tree-row", { hasText: text }).first();

// Off-camera starts, used only when a recording begins at that beat (a partial re-record).

async function prepareLibrary(page) {
  const { sidebar } = await openLibrary(page);
  await sidebar.locator(".tree-row", { hasText: "Clinical NLP" }).first().click();
  await pause(1200);
}

async function prepareAlignment(page) {
  const { sidebar } = await openLibrary(page);
  await sidebar.locator(".tree-row", { hasText: "Alignment" }).first().click();
  await pause(1200);
}

async function prepareManuscript(page) {
  await openManuscript(page);
}

// 1. All papers, then a folder of folders, then the folder the next beats use.
const library = {
  prepare: prepareLibrary,
  async take(page, pointer) {
    const sidebar = await webviewFrame(page, ".tree-row");
    const list = await webviewFrame(page, ".ls-library-search");
    await pause(400);
    await tapOn(page, pointer, sidebarRow(sidebar, "All papers"));
    await linger(pointer, 640, 420, 850, 24);
    await tapOn(page, pointer, sidebarRow(sidebar, "Language models"));
    await linger(pointer, 640, 300, 900, 24);
    await tapOn(page, pointer, sidebarRow(sidebar, "Alignment"));
    await glideTo(pointer, list.locator(".paper-row-main").first(), 700);
    await shot(page, "1-library");
  },
};

// 2. A paper's Details.
const details = {
  prepare: prepareAlignment,
  async take(page, pointer) {
    const list = await webviewFrame(page, ".ls-library-search");
    await tapOn(page, pointer, list.locator(".paper-row-main", { hasText: "Direct Preference" }), { fromLeft: 160 });
    const detail = await webviewFrame(page, ".detail-head");
    await pause(300);
    const head = await glideTo(pointer, detail.locator(".detail-head").first(), 700);
    await linger(pointer, head.x, head.y + 60, 850, 20);
    await shot(page, "2-details");
  },
};

// 3. The folder's Share dialog, then Done.
const share = {
  prepare: prepareAlignment,
  async take(page, pointer) {
    const list = await webviewFrame(page, ".ls-library-search");
    await tapOn(page, pointer, list.locator('[data-act="share"]'));
    await pause(400);
    await tapOn(page, pointer, list.locator(".ls-menu-item", { hasText: "Share folder" }), { ms: 800 });
    const create = list.getByText("Create link").first();
    const at = await pointOf(create);
    await pointer.moveTo(at.x - 60, at.y + 20, 700);
    await linger(pointer, at.x - 60, at.y + 20, 850, 20);
    await tapOn(page, pointer, list.getByRole("button", { name: "Done" }).first(), { ms: 700 });
    await shot(page, "3-share");
  },
};

// 4. The paper's PDF from its Details; its note in the reader's own Notes panel; the equation extracted into the note,
// then Mathematica solves it and Python plots the preference probability, all inside the reader tab.
const equation = {
  prepare: prepareAlignment,
  async take(page, pointer, _context, mark) {
    const list = await webviewFrame(page, ".ls-library-search");
    if (!(await webviewFrame(page, ".detail-head", 1500).then(() => true, () => false))) {
      await tapOn(page, pointer, list.locator(".paper-row-main", { hasText: "Direct Preference" }), { fromLeft: 160 });
    }
    const detail = await webviewFrame(page, ".detail-head");
    await tapOn(page, pointer, detail.locator("button.open-btn").first());
    mark(0);
    const reader = await webviewFrame(page, ".textLayer span", 30_000);
    await pause(1500);
    mark(1);
    // The side bar goes, giving the paper and its note the width.
    if (await page.locator(".part.sidebar").isVisible()) await tapOn(page, pointer, activity(page, "LabShelf"));
    // The reader's toolbar shows when the pointer nears its top; its Notes button opens the paper's notes beside the pages.
    await pointer.moveTo(300, 62, GLIDE);
    await pause(300);
    // The panel's open state outlives the session; it is opened only when closed.
    const card = reader.getByText("The reward DPO never").first();
    const runAll = reader.locator(".qmd-note-run-all").first();
    if (!(await card.isVisible()) && !(await runAll.isVisible())) await tapOn(page, pointer, reader.locator('button[aria-label="Notes"]').first(), { ms: 500 });
    await card.waitFor({ timeout: 15_000 });
    // The panel is narrow at first: its edge is dragged out to give the note half the tab.
    const edge = await reader.locator("#sidebar-resizer").boundingBox();
    if (edge && edge.x < 560) {
      const from = { x: edge.x + edge.width / 2, y: 450 };
      await sweep(page, pointer, from, { x: 640, y: 450 }, 800);
    }
    if (!(await runAll.isVisible())) await tapOn(page, pointer, card);
    await runAll.waitFor({ timeout: 15_000 });
    await pause(400);
    if (!(await reader.locator(".qmd-cell-code").first().isVisible())) await tapOn(page, pointer, reader.locator(".qmd-note-advanced").first());
    // The pages scroll down to Eq. (4) on page 4.
    await pointer.moveTo(1050, 480, GLIDE);
    await scrollUntil(page, () => pdfY(reader, "takes the form:"), { top: 200, bottom: 340, step: 70 });
    await pause(300);
    await pointer.moveTo(1000, 62, GLIDE);
    await pause(300);
    await tapOn(page, pointer, reader.locator('button[aria-label^="Extract equation"], button[title^="Extract equation"]').first(), { ms: 500 });
    const above = await textBox(reader, "takes the form:");
    const number = await textBox(reader, "(4)");
    const left = await textBox(reader, "Deriving the DPO objective.");
    if (!above || !number || !left) throw new Error("equation: the lines around Eq. (4) are not on screen");
    await sweep(page, pointer, { x: left.x + 50, y: above.y + above.height + 2 }, { x: number.x + number.width + 4, y: number.y + number.height + 9 });
    mark(0);
    await reader.locator(".equation-copy").waitFor({ timeout: 60_000 });
    await pause(300);
    mark(1);
    const rendered = await pointOf(reader.locator(".equation-render").first());
    await pointer.moveTo(rendered.x, rendered.y, GLIDE);
    await linger(pointer, rendered.x, rendered.y, 850, 30);
    await shot(page, "4-popover");
    await tapOn(page, pointer, reader.locator(".equation-copy"));
    // A click opens the paragraph's Markdown source; `$$tex$$` on a line after a blank one becomes display math.
    const end = await textBox(reader, "exponentiated reward:", { scope: ".ProseMirror" });
    if (!end) throw new Error("equation: the note's paragraph is not on screen");
    await tap(page, pointer, end.x + end.width - 12, end.y + end.height / 2);
    await pause(350);
    await page.keyboard.press("Meta+ArrowRight");
    await pause(200);
    await page.keyboard.press("Enter");
    await pause(150);
    await page.keyboard.press("Enter");
    await typeHuman(page, "$$");
    await page.keyboard.press("Meta+V");
    await pause(350);
    await typeHuman(page, "$$");
    await pause(250);
    await page.keyboard.press("Escape");
    const solving = await textBox(reader, "Solving it for the reward", { scope: ".ProseMirror" });
    if (solving) await linger(pointer, solving.x + 150, solving.y - 50, 850, 30);
    await shot(page, "4-pasted");
    await tapOn(page, pointer, reader.locator(".qmd-note-run-all:visible").first());
    mark(0);
    await waitForOutputs(reader);
    await pause(500);
    mark(1);
    const cell = await reader.locator(".qmd-cell-code").first().boundingBox();
    const math = { x: cell.x + 160, y: cell.y + cell.height + 45 };
    await pointer.moveTo(math.x, math.y, GLIDE);
    await linger(pointer, math.x, math.y, 850, 30);
    await shot(page, "4-math");
    await pointer.moveTo(350, 520, 500);
    for (let i = 0; i < 40; i += 1) { await page.mouse.wheel(0, 18); await pause(30); }
    await pause(300);
    await pointer.moveTo(250, 560, 700);
    await pointer.moveTo(500, 430, 1000);
    await shot(page, "4-plot");
  },
};

/** Waits until both cells of the note ran: each status then offers Run again. */
async function waitForOutputs(note, timeout = 120_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if ((await note.getByText("Run again").count()) >= 2) return;
    await pause(500);
  }
  throw new Error("equation: the note's cells did not finish");
}

// 5. Templates, from the sidebar.
const templates = {
  prepare: (page) => openLibrary(page),
  async take(page, pointer, _context, mark) {
    if (!(await page.locator(".part.sidebar").isVisible())) await tapOn(page, pointer, activity(page, "LabShelf"));
    const sidebar = await webviewFrame(page, ".tree-row");
    await tapOn(page, pointer, sidebarRow(sidebar, "Explore templates"));
    mark(0);
    await webviewFrame(page, "text=LabShelf Community", 20_000);
    await pause(2500);
    mark(1);
    await pointer.moveTo(500, 420, 700);
    await pointer.moveTo(1150, 400, 1000);
    await shot(page, "5-templates");
  },
};

// 6. All projects, a project's Details, then the LaTeX project opened from the sidebar, built in its preview.
const projects = {
  prepare: (page) => openLibrary(page),
  async take(page, pointer, _context, mark) {
    const sidebar = await webviewFrame(page, ".tree-row");
    await tapOn(page, pointer, sidebarRow(sidebar, "All projects"));
    mark(0);
    const list = await webviewFrame(page, "text=Last modified", 20_000);
    await pause(1200);
    mark(1);
    // A click on the row selects it and shows its Details; a click on the title opens the project.
    const title = await pointOf(list.getByText("Scaling laws, in brief", { exact: true }).first());
    const owner = await pointOf(list.getByText("Owner", { exact: true }).first());
    await pointer.moveTo(owner.x + 10, title.y, GLIDE);
    // The attempt stays in the video only if the Details pane opens (see the report).
    mark(0);
    await tap(page, pointer, owner.x + 10, title.y, { ms: 100 });
    const placeholder = list.getByText("Select a project to see its details").first();
    await pause(2500);
    const opened = (await list.locator(".paper-row.selected").count()) > 0 && !(await placeholder.isVisible());
    console.log(`projects: Details pane ${opened ? "opened" : "did not open"}`);
    mark(1);
    if (opened) {
      await pointer.moveTo(1250, 260, 700);
      await linger(pointer, 1250, 260, 850, 20);
    }
    await shot(page, "6-details");
    // The rows answer no click in this host (see the report), so the Typst project opens from My projects in the side bar.
    await pointer.moveTo(title.x + 260, title.y + 10, 700);
    await pointer.moveTo(title.x + 260, title.y + 34, 700);
    await tapOn(page, pointer, sidebarRow(sidebar, "Scaling laws, in brief"));
    mark(0);
    await webviewFrame(page, ".source-editor-toolbar", 30_000);
    await pause(2500);
    mark(1);
    await pointer.moveTo(1150, 220, 700);
    await linger(pointer, 1150, 220, 900, 25);
    await shot(page, "6-typst");
    // Back to the Library side bar, and the LaTeX project from My projects.
    let bar = await webviewFrame(page, ".tree-row");
    await tapOn(page, pointer, bar.locator('[aria-label^="Close"], [title^="Close"]').first());
    await pause(800);
    bar = await webviewFrame(page, ".tree-row");
    await tapOn(page, pointer, sidebarRow(bar, "llm-reasoning-notes"));

    mark(0);
    await webviewFrame(page, ".source-editor-toolbar", 30_000);
    const preview = await webviewFrame(page, ".rd-preview-cites", 60_000);
    await pause(1000);
    mark(1);
    await tapOn(page, pointer, preview.getByText("Recompile").first());
    mark(0);
    await waitCompiled(preview);
    await pause(500);
    mark(1);
    // The side bar goes, giving the source and the PDF the width.
    await tapOn(page, pointer, activity(page, "LabShelf"));
    await pause(500);
    await shot(page, "6-project");
  },
};

// 7. A highlight cited into the manuscript, then its hover card.
const cite = {
  prepare: prepareManuscript,
  async take(page, pointer, _context, mark) {
    const editor = await webviewFrame(page, ".source-editor-toolbar");
    // The wheel turns over the line numbers, where no citation card can open under the pointer.
    await pointer.moveTo(90, 500, GLIDE);
    await scrollUntil(page, () => lineY(editor, "principles can replace"), { top: 300, bottom: 520 });
    await pause(300);
    const end = await textInLine(editor, "principles can replace", "constitutional}.");
    await tap(page, pointer, end.x + end.width + 4, end.y + end.height / 2);
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await typeHuman(page, "Gains need scale \\cite{wei");
    await editor.locator(".cm-tooltip-autocomplete").waitFor({ timeout: 10_000 });
    await pause(500);
    await page.keyboard.press("Enter");
    await pause(700);
    for (let i = 0; i < 3; i += 1) { await page.keyboard.press("ArrowDown"); await pause(300); }
    await pause(300);
    await page.keyboard.press("Enter");
    await pause(700);
    await shot(page, "7-cited");
    const key = await textInLine(editor, "Gains need scale", "wei2022chainofthought");
    const at = { x: key.x + key.width / 2, y: key.y + key.height / 2 };
    await pointer.moveTo(at.x, at.y, GLIDE);
    await editor.getByText("Cited passage").first().waitFor({ timeout: 5000 }).catch(() => undefined);
    await linger(pointer, at.x, at.y, 1200, 4);
    await shot(page, "7-popup");
    void mark;
  },
};

// 8. Consult a code file from the editor's toolbar, insert a listing, and show the link it keeps to the file.
const consult = {
  prepare: prepareManuscript,
  async take(page, pointer, _context, mark) {
    const editor = await webviewFrame(page, ".source-editor-toolbar");
    // The wheel turns over the line numbers, where no citation card can open under the pointer.
    await pointer.moveTo(90, 450, 700);
    await scrollUntil(page, () => lineY(editor, "lets a model act on what it reads"), { top: 200, bottom: 330, direction: -1 });
    await pause(300);
    const reads = await textInLine(editor, "lets a model act on what it reads", "reads.");
    await tap(page, pointer, reads.x + reads.width + 4, reads.y + reads.height / 2);
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await tapOn(page, pointer, editor.locator('.source-editor-toolbar [aria-label="Consult"]').first());
    await pause(300);
    await tapOn(page, pointer, editor.getByText("Code", { exact: true }).first(), { ms: 700 });
    await pause(500);
    await tapOn(page, pointer, editor.getByText("vote.py").first(), { ms: 700 });
    mark(0);
    await editor.locator(".cm-line", { hasText: "def majority_vote" }).first().waitFor({ timeout: 15_000 });
    await pause(700);
    mark(1);
    const from = await textInLine(editor, "def majority_vote", "def");
    const to = await textInLine(editor, "return answer, votes", "len(answers)");
    await sweep(page, pointer, { x: from.x + 1, y: from.y + from.height / 2 }, { x: to.x + to.width + 2, y: to.y + to.height / 2 });
    await pause(400);
    await tapOn(page, pointer, editor.locator('[aria-label^="Insert listing"], [title^="Insert listing"]').first(), { ms: 700 });
    await pause(800);
    await shot(page, "8-inserted");
    await tapOn(page, pointer, editor.locator('[aria-label="Close"], [title="Close"]').last(), { ms: 700 });
    await pause(500);
    const link = await textInLine(editor, "labshelf:code analysis/vote.py", "majority_vote");
    await pointer.moveTo(link.x + link.width / 2, link.y + link.height / 2, GLIDE);
    await linger(pointer, link.x + link.width / 2, link.y + link.height / 2, 850, 4);
    await shot(page, "8-linked");
  },
};

// 9. A function plot from the figure editor into the Results section, its pgfplots source, then the built PDF.
const figure = {
  prepare: prepareManuscript,
  async take(page, pointer, _context, mark) {
    const editor = await webviewFrame(page, ".source-editor-toolbar");
    const preview = await webviewFrame(page, ".rd-preview-cites");
    // The wheel turns over the line numbers, where no citation card can open under the pointer.
    await pointer.moveTo(90, 500, 700);
    await scrollUntil(page, () => lineY(editor, "\\section{Discussion}"), { top: 380, bottom: 720 });
    await pause(300);
    const y = await lineY(editor, "\\section{Discussion}");
    await tap(page, pointer, 200, y - 20);
    await tapOn(page, pointer, editor.locator('.source-editor-toolbar [aria-label="Insert Figure"]').first());
    mark(0);
    await editor.getByText("New figure").first().waitFor({ timeout: 15_000 });
    await pause(300);
    mark(1);
    await tapOn(page, pointer, editor.getByText("Functions", { exact: true }).first());
    await pause(500);
    await tapOn(page, pointer, editor.getByText("Expression", { exact: true }).first());
    await pause(400);
    // A new function starts as sin(x); its expression field is on the right.
    const field = await editor.evaluateHandle(() => [...document.querySelectorAll("input, textarea")].find((el) => el.value === "sin(x)"));
    const fieldBox = await field.asElement()?.boundingBox();
    if (!fieldBox) throw new Error("figure: no expression field holds sin(x)");
    await tap(page, pointer, fieldBox.x + fieldBox.width / 2, fieldBox.y + fieldBox.height / 2);
    await page.keyboard.press("Meta+A");
    await typeHuman(page, "3*sin(3*x)/x");
    await page.keyboard.press("Enter");
    await pointer.moveTo(560, 450, 700);
    await pointer.moveTo(820, 330, 700);
    await shot(page, "9-editor");
    await tapOn(page, pointer, editor.getByText("Insert figure", { exact: true }).first());
    await pause(800);
    // The generated pgfplots source, read down with the pointer.
    const axis = await lineY(editor, "\\begin{axis}");
    if (axis !== null) { await pointer.moveTo(300, axis - 60, 700); await pointer.moveTo(420, axis + 60, 700); }
    await shot(page, "9-source");
    mark(0);
    await pause(1500);
    await waitCompiled(preview);
    await pause(500);
    mark(1);
    await pointer.moveTo(1100, 450, 700);
    await scrollUntil(page, () => pdfY(preview, "Function plot"), { top: 520, bottom: 700, step: 40 });
    const caption = await textBox(preview, "Function plot");
    if (caption) await linger(pointer, caption.x + 40, caption.y - 120, 850, 30);
    await shot(page, "9-built");
  },
};

// 10. The document map between the source and the PDF: hovered, it opens the outline; a heading moves both sides.
const outline = {
  prepare: prepareManuscript,
  async take(page, pointer) {
    const editor = await webviewFrame(page, ".source-editor-toolbar");
    const rows = editor.locator(".ls-docmap-row");
    const first = await pointOf(rows.first());
    const last = await pointOf(rows.last());
    await pointer.moveTo(first.x, first.y, GLIDE);
    await pointer.moveTo(last.x, last.y, 1000);
    await pause(300);
    await shot(page, "10-outline");
    const heading = editor.locator('[class*="docmap"]').getByText("Experiments", { exact: true }).first();
    const at = await pointOf(heading);
    await pointer.moveTo(at.x, at.y, 700);
    await pause(300);
    await tap(page, pointer, at.x, at.y, { ms: 200 });
    await pause(700);
    await pointer.moveTo(350, 300, 1000);
    await linger(pointer, 350, 300, 900, 20);
    await pointer.moveTo(1050, 300, 700);
    await linger(pointer, 1050, 300, 850, 20);
    await shot(page, "10-jumped");
  },
};

export const TOUR_BEATS = { library, details, equation, templates, projects, cite, consult, figure, outline };
