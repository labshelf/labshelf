// The Connections card at the top of the AI category: notices of keys added in another app, one row per connection (key state, Local tag,
// Test, Edit, Remove with a confirm step), the inline add or edit form and the Local only switch. Without LabShelf Helper in the browser it
// says only that AI needs the Helper.
import { renderElement, renderSettingRow, renderSettingsSection, renderSwitch } from "../../ui/dom/index.js";
import { AI_PROVIDER_NAMES, describeAiKeyNotice, isLocalConnection, type AiConnection } from "../../ai/aiSettings.js";
import type { AiSettingsSnapshot } from "../aiSettingsTab.js";
import { renderAiButton, renderLiveLine, type AiSend } from "./aiCardParts.js";
import { renderConnectionForm } from "./aiConnectionForm.js";
import { renderStatusLine } from "./settingsText.js";

export interface AiCardView {
  element: HTMLElement;
  show(ai: AiSettingsSnapshot): void;
}

const LOCAL_ONLY_TEXT = "No AI request leaves this computer. Only connections to a local server stay usable; features fall back to their local methods.";

function keyStatus(ai: AiSettingsSnapshot, connection: AiConnection): { text: string; tone: "ok" | "idle" } {
  if (ai.keys.includes(connection.id)) return { text: "Key stored on this device", tone: "ok" };
  if (isLocalConnection(connection)) return { text: "Local server, no key needed", tone: "ok" };
  return { text: "No key", tone: "idle" };
}

export function renderAiConnectionsCard(send: AiSend): AiCardView {
  let last: AiSettingsSnapshot | undefined;
  /** The connection whose Remove waits for its confirm, kept across states. */
  let confirming: string | undefined;
  const notices = renderElement("div", { class: "st-ai-notices" });
  const list = renderElement("div", { class: "st-ai-list", role: "list", "aria-label": "AI connections" });
  const add = renderAiButton("Add connection", "plus");
  const form = renderConnectionForm("ai-connection-form", send, () => { add.hidden = false; add.focus(); });
  add.addEventListener("click", () => { add.hidden = true; form.openAdd(); });
  const localOnly = renderSwitch("ai-local-only", (checked) => { if (last) send({ op: "setSettings", settings: { ...last.settings, localOnly: checked } }); });
  const localRow = renderSettingRow({ label: "Local only", labelFor: localOnly.id, description: LOCAL_ONLY_TEXT }, localOnly);
  const section = renderSettingsSection({ title: "Connections", description: "The AI services LabShelf can reach. Keys stay in this app and are never copied to another." },
    notices, list, renderElement("div", { class: "settings-actions" }, add), form.element, localRow);
  const unavailable = renderSettingsSection({ title: "AI needs LabShelf Helper",
    description: "AI features need LabShelf Helper in the browser, so requests and keys stay on your computer. Set it up in Tools." });
  unavailable.hidden = true;
  const element = renderElement("div", { class: "st-ai-cards" }, unavailable, section);

  const renderNotices = (ai: AiSettingsSnapshot): void => {
    notices.replaceChildren(...ai.notices.map((notice) => {
      const addKey = renderAiButton("Add key", "key");
      addKey.addEventListener("click", () => { add.hidden = true; form.openAdd(notice.provider); });
      const dismiss = renderAiButton("Don't use here");
      dismiss.addEventListener("click", () => send({ op: "dismissNotice", provider: notice.provider }));
      return renderElement("div", { class: "st-preview-note st-ai-notice", role: "note" },
        renderElement("span", { text: describeAiKeyNotice(notice) }), renderElement("div", { class: "settings-actions" }, addKey, dismiss));
    }));
  };

  const connectionRow = (ai: AiSettingsSnapshot, connection: AiConnection): HTMLElement => {
    const local = isLocalConnection(connection);
    const tag = local ? renderElement("span", { class: "st-tag", "data-tag": "local", text: "Local" }) : null;
    const key = renderStatusLine();
    key.show(keyStatus(ai, connection));
    const result = renderLiveLine();
    result.show(ai.tests[`connection:${connection.id}`]);
    const detail = [AI_PROVIDER_NAMES[connection.provider], connection.provider === "custom" ? connection.baseUrl ?? "" : ""].filter((part) => part !== "").join(" · ");
    let actions: HTMLElement;
    if (confirming === connection.id) {
      const remove = renderAiButton(`Remove ${connection.name}`, "trash", "ls-btn st-btn-danger");
      remove.addEventListener("click", () => { confirming = undefined; send({ op: "removeConnection", id: connection.id }); });
      const keep = renderAiButton("Cancel");
      keep.addEventListener("click", () => { confirming = undefined; if (last) show(last); });
      actions = renderElement("div", { class: "settings-actions", role: "group", "aria-label": `Remove ${connection.name}?` },
        renderElement("span", { class: "st-ai-confirm", text: "Remove this connection and its key?" }), remove, keep);
    } else {
      const test = renderAiButton("Test", "play");
      test.setAttribute("aria-label", `Test ${connection.name}`);
      test.addEventListener("click", () => send({ op: "test", target: `connection:${connection.id}` }));
      const edit = renderAiButton("Edit", "edit");
      edit.setAttribute("aria-label", `Edit ${connection.name}`);
      edit.addEventListener("click", () => { add.hidden = true; form.openEdit(connection); });
      const remove = renderAiButton("Remove", "trash");
      remove.setAttribute("aria-label", `Remove ${connection.name}`);
      remove.addEventListener("click", () => { confirming = connection.id; if (last) show(last); list.querySelector<HTMLButtonElement>(".st-btn-danger")?.focus(); });
      actions = renderElement("div", { class: "settings-actions" }, test, edit, remove);
    }
    const row = renderSettingRow({ label: connection.name, description: detail, head: [tag], after: [key.element, result.element] }, actions);
    row.setAttribute("role", "listitem");
    row.dataset["connection"] = connection.id;
    return row;
  };

  function show(ai: AiSettingsSnapshot): void {
    last = ai;
    unavailable.hidden = ai.available;
    section.hidden = !ai.available;
    if (!ai.available) return;
    if (confirming && !ai.settings.connections.some((c) => c.id === confirming)) confirming = undefined;
    renderNotices(ai);
    // The rows are drawn again; a focused button of a row gets the focus back in its new copy.
    const focused = list.contains(document.activeElement) ? document.activeElement as HTMLElement : undefined;
    const focusRow = focused?.closest<HTMLElement>("[data-connection]")?.dataset["connection"];
    const focusLabel = focused?.getAttribute("aria-label") ?? focused?.textContent;
    list.replaceChildren(...(ai.settings.connections.length === 0
      ? [renderElement("p", { class: "settings-desc", text: "No connections yet. Add one to use AI features." })]
      : ai.settings.connections.map((connection) => connectionRow(ai, connection))));
    if (focusRow) {
      const row = [...list.querySelectorAll<HTMLElement>("[data-connection]")].find((r) => r.dataset["connection"] === focusRow);
      const buttons = [...(row?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
      buttons.find((b) => (b.getAttribute("aria-label") ?? b.textContent) === focusLabel)?.focus();
    }
    form.show(ai);
    localOnly.checked = ai.settings.localOnly;
  }
  return { element, show };
}
