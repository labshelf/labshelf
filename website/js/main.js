// Starts the site's links, overlays, and manual reader.

import { initCopyButtons } from "./copyButtons.js";
import { initPopover } from "./popover.js";
import { initClips } from "./page/clips.js";
import { initFeatures } from "./page/features.js";
import { initHeroTour } from "./page/heroTour.js";
import { initIntroThread } from "./page/introThread.js";
import { initSiteRail } from "./page/siteRail.js";
import {
  initAppearance,
  initHighlightsList,
  initOutline,
  initSearch,
  initSectionPreviews,
  initSelectionBar,
  initSidePanelTabs,
} from "./manual/index.js";

initPopover();
initCopyButtons();

initSiteRail();
initIntroThread();
initHeroTour();
initFeatures();
initClips();

initAppearance();
initOutline();
initSidePanelTabs();
initHighlightsList();
initSelectionBar();
initSectionPreviews();
initSearch();
