// Lets visitors browse the workspace recordings with one player shared by all six topics.

export function initFeatures() {
  const gallery = document.getElementById("features");
  if (!gallery) return;
  const panels = [...gallery.querySelectorAll(".feature-panel")];
  const topics = [...gallery.querySelectorAll(".feature-topics a")];
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const player = document.createElement("video");
  player.className = "feature-player";
  player.muted = true;
  player.defaultMuted = true;
  player.playsInline = true;
  player.loop = true;
  player.preload = "none";

  const playback = document.createElement("button");
  playback.type = "button";
  playback.className = "feature-play";
  let activeClip;
  let inView = false;
  let wantsPlayback = !motion.matches;

  function updateControl() {
    const action = player.paused ? "Play" : "Pause";
    playback.textContent = action;
    playback.setAttribute("aria-label", `${action} recording: ${activeClip.textContent}`);
  }

  function syncPlayback() {
    if (!inView || document.hidden) {
      player.pause();
      return;
    }
    if (!player.firstElementChild) {
      for (const format of ["webm", "mp4"]) {
        const source = document.createElement("source");
        source.src = `${activeClip.dataset.media}.${format}`;
        source.type = `video/${format}`;
        player.append(source);
      }
      player.load();
    }
    if (wantsPlayback) player.play().catch(updateControl);
    else player.pause();
  }

  function selectClip(button) {
    if (button === activeClip) return;
    activeClip?.setAttribute("aria-pressed", "false");
    activeClip = button;
    button.setAttribute("aria-pressed", "true");
    player.poster = `${button.dataset.media}.jpg`;
    player.setAttribute("aria-label", button.textContent);
    player.replaceChildren();
    player.load();
    updateControl();
    syncPlayback();
  }

  for (const link of gallery.querySelectorAll(".feature-recordings a")) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.media = link.getAttribute("href").replace(/\.mp4$/, "");
    button.textContent = link.textContent;
    button.setAttribute("aria-pressed", "false");
    button.addEventListener("click", () => selectClip(button));
    link.replaceWith(button);
  }

  function selectTopic(panel) {
    for (const candidate of panels) candidate.hidden = candidate !== panel;
    for (const link of topics) {
      if (link.hash === `#${panel.id}`) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
    if (player.parentElement === panel) return;
    const choices = panel.querySelector(".feature-recordings");
    choices.append(playback);
    choices.after(player);
    selectClip(choices.querySelector("[data-media]"));
  }

  function showFragment() {
    const panel = panels.find(candidate => `#${candidate.id}` === location.hash);
    if (panel) {
      selectTopic(panel);
      gallery.scrollIntoView({ block: "start", behavior: "instant" });
    } else if (!activeClip || !location.hash || location.hash === "#features") {
      selectTopic(panels[0]);
    }
  }

  for (const link of topics) {
    link.addEventListener("click", event => {
      if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (location.hash !== link.hash) history.pushState(null, "", link.hash);
      selectTopic(document.getElementById(link.hash.slice(1)));
    });
  }
  addEventListener("hashchange", showFragment);
  showFragment();

  player.addEventListener("play", updateControl);
  player.addEventListener("pause", updateControl);
  playback.addEventListener("click", () => {
    wantsPlayback = player.paused;
    syncPlayback();
  });
  motion.addEventListener("change", () => {
    wantsPlayback = !motion.matches;
    syncPlayback();
  });
  document.addEventListener("visibilitychange", syncPlayback);
  const visibleFraction = 0.15;
  const observer = new IntersectionObserver(([entry]) => {
    inView = entry.intersectionRatio >= visibleFraction;
    syncPlayback();
  }, { threshold: visibleFraction });
  observer.observe(player);
}
