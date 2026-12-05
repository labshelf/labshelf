// Starts the beta page: the navigation rail the homepage uses, and the survey form embedded from Tally.

import { initSiteRail } from "./page/siteRail.js";

/** Loads Tally's embed script, which sets each form's address and keeps its height to its content; without the script, the forms still open at their fixed height. */
function loadSurvey() {
  const frames = [...document.querySelectorAll("iframe[data-tally-src]:not([src])")];
  if (!frames.length) return;
  const withoutScript = () => {
    for (const frame of frames) frame.src = frame.dataset.tallySrc;
  };
  const script = document.createElement("script");
  script.src = "https://tally.so/widgets/embed.js";
  script.onload = () => (window.Tally ? window.Tally.loadEmbeds() : withoutScript());
  script.onerror = withoutScript;
  document.body.append(script);
}

initSiteRail();
loadSurvey();
