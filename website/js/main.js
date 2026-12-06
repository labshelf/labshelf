// Starts the homepage's links, overlays and recorded clips; the manual has its own page (manual.html, js/manualPage.js).

import { initCopyButtons } from "./copyButtons.js";
import { initPopover } from "./popover.js";
import { initClips } from "./page/clips.js";

initPopover();
initCopyButtons();
initClips();
