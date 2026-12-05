// Draws the opening's thread from where the words sit on screen: from the end of the highlighted passage to the note's link to its page, and from there to the manuscript's lens.

const NS = "http://www.w3.org/2000/svg";

export function initIntroThread() {
  const art = document.getElementById("introArt");
  const svg = document.getElementById("artThread");
  if (!art || !svg) return;
  const from = document.getElementById("artFrom");
  const cite = document.getElementById("artCite");
  const lens = document.getElementById("artLens");
  const note = art.querySelector(".art-note");
  const quote = art.querySelector(".art-quote");

  function add(tag, attrs) {
    const el = document.createElementNS(NS, tag);
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
    svg.append(el);
  }

  function draw() {
    svg.replaceChildren();
    if (getComputedStyle(svg).display === "none") return;
    const box = art.getBoundingClientRect();
    if (!box.width) return;
    const u = box.width / 100;
    const at = (x, y) => [Math.round((x - box.left) * 10) / 10, Math.round((y - box.top) * 10) / 10];
    const last = [...from.getClientRects()].at(-1);
    const [ax, ay] = at(last.right, last.bottom - last.height * 0.2);
    const c = cite.getBoundingClientRect();
    const [bx, by] = at(c.left - 1.4 * u, c.top + c.height / 2);
    const l = lens.getBoundingClientRect();
    const [dx, dy] = at(l.right + 1.4 * u, l.top + l.height / 2);
    // The lane: the note's empty left margin, where the thread runs clear of the text.
    const lane = at(note.getBoundingClientRect().left, 0)[0] + 4 * u;
    const top = at(0, quote.getBoundingClientRect().top)[1] - 1.5 * u;
    const r = 3 * u;
    add("path", { d: `M${ax},${ay} C${ax},${top} ${lane},${ay} ${lane},${top + r} L${lane},${by - r} Q${lane},${by} ${lane + r},${by} L${bx},${by}` });
    add("path", { d: `M${lane},${by - r} L${lane},${dy - r} Q${lane},${dy} ${Math.max(dx, lane - r)},${dy}` });
    for (const [x, y] of [[ax, ay], [bx, by], [dx, dy]]) add("circle", { cx: x, cy: y, r: 0.75 * u });
  }

  new ResizeObserver(draw).observe(art);
  document.fonts?.ready.then(draw);
  addEventListener("load", draw);
}
