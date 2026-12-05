// Tracks the current homepage section and controls the navigation on wide and narrow screens.

export function initSiteRail() {
  const root = document.documentElement;
  const rail = document.querySelector(".site-rail");
  const toggle = document.getElementById("rail-toggle");
  const wide = matchMedia("(min-width: 880px)");
  const links = [...rail.querySelectorAll('.rail-menu a[href^="#"]')];
  const sections = links.map(link => document.getElementById(link.hash.slice(1)));
  let mobileOpen = false;
  let compact = false;
  try { compact = localStorage.getItem("labshelf.side") === "off"; } catch {}

  function render() {
    const expanded = wide.matches ? !compact : mobileOpen;
    const label = wide.matches
      ? (expanded ? "Collapse navigation" : "Expand navigation")
      : (expanded ? "Close menu" : "Open menu");
    root.classList.toggle("rail-compact", wide.matches && compact);
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.setAttribute("aria-label", label);
    toggle.title = label;
  }

  function closeMobile() {
    if (!mobileOpen) return;
    mobileOpen = false;
    render();
  }

  toggle.addEventListener("click", () => {
    if (wide.matches) {
      compact = !compact;
      try { localStorage.setItem("labshelf.side", compact ? "off" : "on"); } catch {}
    } else {
      mobileOpen = !mobileOpen;
    }
    render();
  });
  rail.addEventListener("click", event => {
    if (event.target.closest("a")) closeMobile();
  });
  document.addEventListener("pointerdown", event => {
    if (!rail.contains(event.target)) closeMobile();
  });
  document.addEventListener("focusin", event => {
    if (!rail.contains(event.target)) closeMobile();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && mobileOpen) {
      closeMobile();
      toggle.focus();
    }
  });
  wide.addEventListener("change", () => {
    mobileOpen = false;
    render();
  });

  function markSection() {
    const line = wide.matches ? 64 : rail.getBoundingClientRect().bottom + 40;
    let current = 0;
    for (let i = 1; i < sections.length; i++) {
      if (sections[i].getBoundingClientRect().top <= line) current = i;
    }
    for (const [i, link] of links.entries()) {
      if (i === current) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    }
  }

  render();
  root.classList.add("rail-enhanced");
  toggle.hidden = false;
  markSection();
  window.addEventListener("scroll", markSection, { passive: true });
  window.addEventListener("resize", markSection);
  window.addEventListener("load", markSection);
}
