// Starts the manual page: copy buttons, popovers, the recorded clips, and the reader drawn around the manual.

import { initCopyButtons } from "./copyButtons.js";
import { initPopover } from "./popover.js";
import { initClips } from "./page/clips.js";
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
initClips();

initAppearance();
initOutline();
initSidePanelTabs();
initHighlightsList();
initSelectionBar();
initSectionPreviews();
initSearch();
