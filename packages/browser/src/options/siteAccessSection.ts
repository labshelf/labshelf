// Builds the Publisher sites card of Finding papers: whether LabShelf may read publisher sites (the all-sites grant), with Allow while it may not.
// The browser's own extension settings take the grant back, so the card offers no button to remove it.
import { renderActionButton, renderElement, renderSettingRow, renderSettingsSection } from "@labshelf/core/dom";
import { runsOnSite } from "../platform/extensionPort";
import { hasSiteAccess, onSiteAccessChanged, requestSiteAccess } from "../platform";

const NOT_GRANTED = "LabShelf looks for PDFs only in open APIs until you allow it to read publisher sites.";
const GRANTED = "LabShelf can read publisher sites to find PDFs and adds Save to Google results in every country.";

/**
 * Appends the card to `host` (nothing on the website), follows the grant as the browser adds or removes it, and asks for it from Allow.
 * @returns a disposer that removes the permission listeners
 */
export function mountSiteAccessSection(host: HTMLElement): () => void {
  // The website has no all-sites grant to ask for: its PDF searches go through the extension, so the card has nothing to show.
  if (runsOnSite()) return () => undefined;
  const row = renderElement("div", {}, renderElement("span", { text: "Checking…" }));
  // Set once a change or a click has shown the state, so the first read finishing late never puts back an older one.
  let shown = false;
  const allow = (): HTMLButtonElement => renderActionButton({
    label: "Allow", icon: "globe",
    onClick: async () => {
      // TRAP: the request is the click's first statement; an await before it loses the user gesture the browser asks for.
      if (await requestSiteAccess()) show(true);
    },
  });
  const show = (granted: boolean): void => {
    shown = true;
    row.replaceChildren(granted
      ? renderSettingRow({ description: GRANTED }, document.createDocumentFragment())
      : renderSettingRow({ description: NOT_GRANTED }, allow()));
  };
  const dispose = onSiteAccessChanged(show);
  // A failed read offers Allow: asking again is harmless, as a request for a granted origin resolves without a prompt.
  void hasSiteAccess().then((granted) => granted, () => false).then((granted) => { if (!shown) show(granted); });
  host.append(renderSettingsSection({ title: "Publisher sites" }, row));
  return dispose;
}
