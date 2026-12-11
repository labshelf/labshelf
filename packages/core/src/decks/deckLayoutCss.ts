// Deck layout CSS: the base layout of a deck size in canvas px and its print CSS in the deck's own unit, shared by the editor frame and the export.
import { deckGridCss, defaultDeckGrid } from "./deckGrid.js";
import { deckCanvasPx, formatDeckSize, type DeckSize } from "./deckSizes.js";
import { posterSettingBounds, posterTypeSizes } from "./posterSections.js";

/** The body text size of the talk scaffold on its 1080 px high canvas. */
const TALK_BODY_PX = 36;

/**
 * The text size of content that neither the theme nor its block sizes: a talk's scaffold body size scaled to the canvas height, and a
 * poster's print-sized body text (the --poster-font-body reflow writes, else that of its paper times the type scale).
 * On body inside :where (zero specificity), so a theme rule on body, the slide, a block or its text wins, and rem keeps its meaning.
 */
function defaultTextSizeCss(size: DeckSize, canvasHeight: number): string[] {
  const talk = Math.round((TALK_BODY_PX * canvasHeight * 100) / 1080) / 100;
  return [
    `:where([data-deck="talk"] body){font-size:${talk}px}`,
    `:where([data-deck="poster"] body){font-size:var(--poster-font-body,calc(${posterTypeSizes(size, 1).body}px * var(--poster-type-scale,1)))}`,
  ];
}

/** The sides of a size as formatDeckSize writes them, e.g. ["33.1", "46.8"]. */
function formatSides(size: DeckSize): [string, string] {
  const [w, h] = formatDeckSize(size).slice(0, -size.unit.length).split("x");
  return [w!, h!];
}

/** The block declarations of the properties panel (deckStyle.ts) that its children inherit over the theme's rules for them. */
const TEXT_INHERIT = ["font-family", "font-size", "font-weight", "line-height", "text-align"]
  .map((property) => `[data-block][style*="${property}:"] *{${property}:inherit}`)
  .concat(['[data-block][style^="color:"] *,[data-block][style*=" color:"] *,[data-block][style*=";color:"] *{color:inherit}']);

/**
 * The rules of a sectioned poster's header band and sections: content margin, clipping, figures that keep their caption, and print-sized type from the --poster-font-* variables.
 * The content margin is capped at the largest bound any column layout of the canvas allows (posterSettingBounds of one column, no section margin): the theme's value is used as
 * written, so a hand-written one beyond every bound would else fill the sections until the first poster edit rewrites the theme in range.
 */
function posterRules(canvas: { width: number; height: number }): string[] {
  const margin = `min(var(--poster-content-margin,24px),${posterSettingBounds(canvas.width, canvas.height, [1], 0).contentMargin}px)`;
  return [
    `[data-poster]{box-sizing:border-box;padding:${margin};overflow:hidden;display:flex;flex-direction:column;gap:${margin}}`,
    "[data-poster] figure{margin:0;display:flex;flex-direction:column;min-height:0;flex:1 1 auto}",
    "[data-poster] img{max-width:100%;min-height:0;flex:1 1 auto;object-fit:contain}",
    "[data-poster] h1{font-size:var(--poster-font-title,112px)}",
    "[data-poster] h2{font-size:var(--poster-font-heading,64px)}",
    "[data-poster] p,[data-poster] li{font-size:var(--poster-font-body,42px)}",
    "[data-poster] figcaption{font-size:var(--poster-font-caption,32px)}",
    '[data-poster="header"] p{font-size:var(--poster-font-authors,56px)}',
    // Over `[data-poster] p`: the takeaway sentence of a Main finding section is title-sized, whatever its theme rule's selector.
    "[data-poster] .poster-takeaway{font-size:var(--poster-font-title,112px)}",
  ];
}

/** The base layout CSS: slide canvas in px, absolute blocks, hidden notes, the poster section rules, the default layout grid of the canvas, its cell rules and the default text size. Never written into deck.html. */
export function deckBaseCss(size: DeckSize): string {
  const canvas = deckCanvasPx(size);
  // INVARIANT: the canvas keeps its 2 decimals (String drops trailing zeros), so the slide matches the canvas validateDeck checks blocks against.
  const width = String(canvas.width);
  const height = String(canvas.height);
  const grid = defaultDeckGrid(canvas);
  return [
    "html,body{margin:0;padding:0}",
    `[data-slide]{position:relative;box-sizing:border-box;width:${width}px;height:${height}px;overflow:hidden}`,
    "[data-block]{position:absolute;box-sizing:border-box}",
    "[data-notes]{display:none}",
    // An image alone in its block is a block box: inline, the baseline gap under it makes the block's content taller than the block.
    "[data-block]>img:only-child{display:block}",
    // So is a shape's svg: inline, the line box around it is taller than a thin line shape's 8px block.
    "[data-block]>svg:only-child{display:block}",
    ...posterRules(canvas),
    // A text style the properties panel wrote on a block reaches its headings and paragraphs, over the theme's own.
    ...TEXT_INHERIT,
    // :where keeps the defaults at zero specificity, so theme.css overrides them whatever the order.
    `:where(:root){--deck-grid-columns:${grid.columns};--deck-grid-rows:${grid.rows};--deck-grid-margin:${grid.margin}px;--deck-grid-gutter:${grid.gutter}px}`,
    deckGridCss(),
    ...defaultTextSizeCss(size, canvas.height),
  ].join("\n");
}

/** The print CSS: an @page of the deck's own size and unit with no margin, one slide per page. */
export function deckPrintCss(size: DeckSize): string {
  const [w, h] = formatSides(size);
  return `@page{size:${w}${size.unit} ${h}${size.unit};margin:0}\n@media print{[data-slide]{break-after:page}[data-slide]:last-of-type{break-after:auto}}`;
}
