/**
 * A synthetic three-page paper shaped like the QA's magnetic-pendulum paper (arXiv 2611.38405, cas-sc single column on
 * A4): its arXiv TeX and the text items pdf.js gives for its pages. Page 1 sets equations (1), (2) and (3) about 50 pt
 * apart with an in-text "Eq. (4)" under (3); page 2 the wide equation of motion (4); page 3 prose citing Eq. (4), the
 * numbered scales (5) with their fractions on three text lines, and an unnumbered display under it.
 */
import { createArxivEquationSource, type EprintCache } from "../../src/equations/index";
import type { PdfPageText } from "../../src/paperObjects/index";
import type { FetchLike, ILogger } from "../../src/ports/index.js";
import type { TextItemBox } from "../../src/reader/textLines";
import { tarGz } from "../templates/sources/tarFixture";

export const PAPER_TEX = String.raw`\documentclass{article}
\begin{document}
\section{Model}
The ideal phase follows the output of the sensor,
\begin{equation}
\phi_{ideal}(t) = p\,y(t),
\label{eq:ideal}
\end{equation}
while the measured phase lags behind it by the delay of the sensor and the drive,
\begin{equation}
\phi_{exp}(t) \approx p\,y(t-\tau).
\label{eq:exp}
\end{equation}
The upright state of the pendulum, about which the controller linearises the map, is
\begin{equation}
y^* = [0\ 0]^T,
\label{eq:upright}
\end{equation}
which with Eq.~\eqref{eq:Newton_motion_1} of the next section closes the model.
\section{Equation of motion}
\begin{equation}
J\ddot\theta + c\dot\theta + mgs\sin\theta = T_{mag}(\theta,t) + A_J\cos(\omega t) - k\theta - b\theta^3,
\label{eq:Newton_motion_1}
\end{equation}
\section{Dimensionless formulation}
To reduce the number of parameters that govern the system dynamics, Eq.~\eqref{eq:Newton_motion_1} is transformed
into a dimensionless form with the scales of angle and time
\begin{equation}
y = \frac{\theta}{\theta_s}, \quad x = \frac{t}{t_s},
\label{eq:scales}
\end{equation}
\begin{equation*}
\theta_s = \sqrt{b}, \quad t_s = \sqrt{\frac{J}{mgs}}.
\end{equation*}
where the scales follow from the small oscillations of the pendulum.
\end{document}
`;

/** The LaTeX `listEquations` gives each numbered equation of PAPER_TEX, by number. */
export const LATEX: Record<string, string> = {
  "1": String.raw`\phi_{ideal}(t) = p\,y(t),`,
  "2": String.raw`\phi_{exp}(t) \approx p\,y(t-\tau).`,
  "3": String.raw`y^* = [0\ 0]^T,`,
  "4": String.raw`J\ddot\theta + c\dot\theta + mgs\sin\theta = T_{mag}(\theta,t) + A_J\cos(\omega t) - k\theta - b\theta^3,`,
  "5": String.raw`y = \frac{\theta}{\theta_s}, \quad x = \frac{t}{t_s},`,
};
/** The unnumbered display under (5). */
export const SCALES_LATEX = String.raw`\theta_s = \sqrt{b}, \quad t_s = \sqrt{\frac{J}{mgs}}.`;

export const PAGE_WIDTH = 595;
export const PAGE_HEIGHT = 842;
const LEFT = 57;
const TEXT_WIDTH = 481;
const NUMBER_X = 520;

const item = (str: string, x: number, y: number, width: number, height = 10): TextItemBox => ({ str, x, y, width, height });
const prose = (str: string, y: number): TextItemBox => item(str, LEFT, y, TEXT_WIDTH);
const number = (label: string, y: number): TextItemBox => item(`(${label})`, NUMBER_X, y, 18);
const filler = (from: number, to: number): TextItemBox[] => {
  const out: TextItemBox[] = [];
  for (let y = from; y >= to; y -= 14) { out.push(prose("The pendulum swings above a ring of magnets whose fields add a periodic torque to its motion.", y)); }
  return out;
};

/** Page 3's items, also used for the boxes the reader sends. */
export const PAGE3_ITEMS: TextItemBox[] = [
  prose("To reduce the number of parameters that govern the system dynamics, Eq. (4) is transformed", 760),
  prose("into a dimensionless form with the scales of angle and time of the small oscillations", 746),
  // (5): numerators, main row with the number, denominators, as pdf.js gives a display with two fractions.
  item("θ", 262, 707, 6), item("t", 312, 707, 4),
  item("y =", 245, 700, 16), item(", x =", 270, 700, 30), item(",", 322, 700, 3), number("5", 700),
  item("θ s", 259, 692, 10), item("t s", 309, 692, 8),
  // The unnumbered display under it.
  item("J", 352, 677, 6),
  item("θ s = √ b , t s = √", 245, 670, 100),
  item("mgs", 348, 663, 16),
  prose("where the scales follow from the small oscillations of the pendulum about its rest state.", 640),
  ...filler(626, 400),
];

export function pendulumPages(): PdfPageText[] {
  return [
    {
      pageNumber: 1, width: PAGE_WIDTH, height: PAGE_HEIGHT,
      items: [
        prose("The ideal phase follows the output of the sensor, which reads the angle of the pendulum,", 760),
        prose("and the controller turns it into the phase of the drive that keeps the pendulum upright.", 746),
        prose("Both are written here in the units of the sensor, so the gain p carries the conversion:", 732),
        item("ϕ ideal ( t ) = p y ( t ) ,", 240, 700, 80), number("1", 700),
        prose("while the measured phase lags behind it by the delay of the sensor and the drive,", 676),
        item("ϕ exp ( t ) ≈ p y ( t − τ ) .", 235, 650, 95), number("2", 650),
        prose("The upright state of the pendulum, about which the controller linearises the map, is", 626),
        item("y ∗ = [ 0 0 ] T ,", 265, 600, 60), number("3", 600),
        prose("which with Eq. (4) of the next section closes the model of the magnetic pendulum.", 576),
        ...filler(562, 400),
      ],
    },
    {
      pageNumber: 2, width: PAGE_WIDTH, height: PAGE_HEIGHT,
      items: [
        ...filler(760, 730),
        // The equation of motion: wider than 60% of the text block, so it starts close to the left margin.
        item("J θ ¨ + c θ ˙ + mgs sin θ = T mag ( θ , t ) + A J cos ( ωt ) − kθ − bθ 3 ,", 80, 700, 420), number("4", 700),
        ...filler(676, 400),
      ],
    },
    { pageNumber: 3, width: PAGE_WIDTH, height: PAGE_HEIGHT, items: PAGE3_ITEMS },
  ];
}

const silent: ILogger = { log: async () => undefined, error: async () => undefined };

/** The arXiv equation source over PAPER_TEX, from a cached e-print. */
export function pendulumArxivSource() {
  const bytes = tarGz([{ name: "main.tex", body: PAPER_TEX }]);
  const cache: EprintCache = { read: async () => bytes, write: async () => undefined };
  const fetch: FetchLike = async () => { throw new Error("the cached e-print must be used"); };
  return createArxivEquationSource({ recordOf: async () => ({ doi: "10.48550/arxiv.2611.38405" }), fetch, cache, logger: silent });
}
