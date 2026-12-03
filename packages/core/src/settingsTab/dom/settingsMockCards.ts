// The preview cards of the Settings view: managed tools, the browser's LabShelf Helper and the caches, drawn with illustrative sample data.
// Their buttons and switches change nothing; a click only says so.
import { renderElement, renderIcon, renderSettingRow, renderSettingsSection, renderSwitch, type IconName } from "../../ui/dom/index.js";
import type { SettingsMockCard, SettingsMockPanelItem } from "../catalog.js";
import type { SettingsTabTone } from "../settingsTab.js";
import { PREVIEW_DONE, renderPreviewBadge, renderStatusLine } from "./settingsText.js";

interface SampleButton { label: string; icon: IconName; danger?: boolean }

interface SampleRow {
  label: string;
  /** A word beside the label, e.g. where a tool comes from. */
  tag?: string;
  detail: string;
  status?: { text: string; tone: SettingsTabTone };
  buttons?: SampleButton[];
  /** A switch instead of buttons, starting on or off. */
  toggle?: boolean;
  /** Text before the buttons, e.g. a size. */
  size?: string;
}

const MANAGED_TOOLS: SampleRow[] = [
  { label: "TeX Live", tag: "Managed", detail: "Version 2025 · 412 MB", buttons: [{ label: "Reinstall", icon: "refresh" }, { label: "Remove", icon: "trash" }, { label: "Reveal", icon: "folder-open" }] },
  { label: "Python", tag: "System", detail: "3.12.4 at /opt/homebrew/bin/python3", buttons: [{ label: "Install a managed copy", icon: "download" }] },
  { label: "pix2tex", tag: "Managed", detail: "Version 0.1.4 · 1.1 GB, with its model", buttons: [{ label: "Reinstall", icon: "refresh" }, { label: "Remove", icon: "trash" }] },
  { label: "pandoc", tag: "Managed", detail: "Version 3.14 · 180 MB", buttons: [{ label: "Reinstall", icon: "refresh" }, { label: "Remove", icon: "trash" }] },
  { label: "Chrome for deck export", tag: "Not found", detail: "Needed to export HTML decks as PDF · 160 MB to download", buttons: [{ label: "Install", icon: "download" }] },
  { label: "R", tag: "System", detail: "Rscript 4.4.1 at /usr/local/bin/Rscript", buttons: [{ label: "Reveal", icon: "folder-open" }] },
  { label: "Mathematica", tag: "Not found", detail: "LabShelf cannot install it; install it from Wolfram and it is found on PATH." },
  { label: "Tools folder", detail: "~/Library/Application Support/LabShelf/tools · 1.7 GB in total", buttons: [{ label: "Reveal", icon: "folder-open" }] },
];

const HELPER: SampleRow[] = [
  { label: "Connection", detail: "The browser reaches the helper through its native host.", status: { text: "Connected · version 0.9.2 · standalone", tone: "ok" }, buttons: [{ label: "Repair connection", icon: "wrench" }] },
  { label: "Update automatically", detail: "Install new versions of the helper when the browser starts.", toggle: true },
  { label: "Updates", detail: "Last checked today at 09:12. Version 0.9.2 is the latest.", buttons: [{ label: "Check for update", icon: "refresh" }] },
  { label: "Data folder", detail: "~/Library/Application Support/LabShelf Helper · build copies take 240 MB", buttons: [{ label: "Clear build copies", icon: "trash" }, { label: "Reveal", icon: "folder-open" }] },
  { label: "Uninstall", detail: "Removes the helper and its data folder. Your library is not touched.", buttons: [{ label: "Uninstall…", icon: "trash", danger: true }] },
];

const CACHES: SampleRow[] = [
  { label: "Similar papers index", detail: "Rebuilt from your papers when needed.", size: "84 MB", buttons: [{ label: "Clear", icon: "trash" }] },
  { label: "OpenAlex cache", detail: "Paper details looked up online.", size: "12 MB", buttons: [{ label: "Clear", icon: "trash" }] },
  { label: "Build cache", detail: "Intermediate files of LaTeX and Typst builds.", size: "640 MB", buttons: [{ label: "Clear", icon: "trash" }] },
  { label: "OCR languages", detail: "eng, por — downloaded again on first use.", size: "31 MB", buttons: [{ label: "Clear", icon: "trash" }] },
  { label: "Typst packages", detail: "Packages your Typst projects import.", size: "22 MB", buttons: [{ label: "Clear", icon: "trash" }] },
];

const SAMPLES: Record<SettingsMockCard, { rows: SampleRow[]; total?: string }> = {
  managedTools: { rows: MANAGED_TOOLS },
  helperManager: { rows: HELPER },
  caches: { rows: CACHES, total: "789 MB in total" },
};

function sampleButton(button: SampleButton, onClick: () => void): HTMLButtonElement {
  const element = renderElement("button", { class: `ls-btn${button.danger ? " st-btn-danger" : ""}`, type: "button", html: renderIcon(button.icon) });
  element.append(renderElement("span", { text: button.label }));
  element.addEventListener("click", onClick);
  return element;
}

function sampleRow(card: SettingsMockCard, row: SampleRow, index: number, said: () => void): HTMLElement {
  const tag = row.tag ? renderElement("span", { class: "st-tag", "data-tag": row.tag.toLowerCase().replace(/\s+/g, "-"), text: row.tag }) : null;
  const status = renderStatusLine();
  status.show(row.status);
  const controls: Node[] = [];
  if (row.size) controls.push(renderElement("span", { class: "st-size", text: row.size }));
  if (row.toggle !== undefined) {
    const toggle = renderSwitch(`preview-${card}-${index}`, () => undefined);
    toggle.checked = row.toggle;
    toggle.setAttribute("aria-label", row.label);
    controls.push(toggle);
  }
  for (const button of row.buttons ?? []) controls.push(sampleButton(button, said));
  return renderSettingRow({ label: row.label, description: row.detail, head: [tag], after: [row.status ? status.element : null] },
    renderElement("div", { class: "settings-actions" }, ...controls));
}

/** A preview card: its title with the Preview badge, what it will do, that its data is a sample, and the sample rows. */
export function renderMockCard(item: SettingsMockPanelItem): HTMLElement {
  const sample = SAMPLES[item.card];
  const said = renderStatusLine();
  const say = (): void => said.show({ text: PREVIEW_DONE, tone: "idle" });
  const section = renderSettingsSection({ title: item.label, description: item.description },
    renderElement("p", { class: "st-preview-note", html: renderIcon("info") },
      renderElement("span", { text: "Not working yet — this shows how it will work, with sample data rather than this computer's." })),
    ...sample.rows.map((row, index) => sampleRow(item.card, row, index, say)),
    said.element);
  section.classList.add("is-preview");
  const heading = section.querySelector("h2");
  heading?.append(renderPreviewBadge());
  if (sample.total) heading?.append(renderElement("span", { class: "st-size st-heading-aside", text: sample.total }));
  return section;
}
