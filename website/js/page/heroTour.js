// Opens one tour scene at a time and shares its current state with the next scene.

import { $, $$ } from "../dom.js";
import { initHeroScenes } from "./heroScenes.js";

export function initHeroTour() {
  const show = $("#show");
  const tabs = $$("#show [role=tab]");
  const slides = $$("#show .hero-slide");
  const captions = $$("#show .hero-cap");

  function open(index) {
    for (const [i, tab] of tabs.entries()) {
      const selected = i === index;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      slides[i].hidden = !selected;
      captions[i].classList.toggle("on", selected);
    }
    show.dispatchEvent(new CustomEvent("hero:open", { detail: index }));
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => open(index));
    tab.addEventListener("keydown", (event) => {
      const last = tabs.length - 1;
      const next = {
        Home: 0,
        End: last,
        ArrowLeft: index === 0 ? last : index - 1,
        ArrowRight: index === last ? 0 : index + 1,
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      open(next);
      tabs[next].focus();
    });
  });
  show.addEventListener("click", (event) => {
    const link = event.target.closest("[data-open-tab]");
    if (!link) return;
    const index = Number(link.dataset.openTab);
    open(index);
    tabs[index].focus({ preventScroll: true });
  });
  initHeroScenes(show);
}
