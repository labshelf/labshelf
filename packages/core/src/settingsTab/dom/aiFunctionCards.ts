// The feature cards of the AI category: Read equations and tables from images (its methods in their fixed order, each with a switch), Glossary
// (Off, On demand or Automatic, and its connection and model) and Similar papers (index, method, embedding model, count, the index line and
// Rebuild). Their controls stay between states and follow each new one.
import { renderElement, renderSettingRow, renderSettingsSection, renderSwitch } from "../../ui/dom/index.js";
import {
  AI_DEFAULT_EMBEDDING_MODELS, AI_DEFAULT_VISION_MODELS, isLocalConnection, SIMILAR_COUNT_MAX, SIMILAR_COUNT_MIN, type AiSettings, type GlossaryMode,
  type SimilarMethod,
} from "../../ai/aiSettings.js";
import { formatBytes } from "../../library/record.js";
import type { AiSettingsSnapshot, Pix2texState } from "../aiSettingsTab.js";
import type { SettingsTabStatus } from "../settingsTab.js";
import { renderAiButton, renderAiPick, renderRadioGroup, renderLiveLine, renderWarning, setButtonText, type AiSend } from "./aiCardParts.js";
import type { AiCardView } from "./aiConnectionsCard.js";
import { renderStatusLine } from "./settingsText.js";

const PIX2TEX_TEXT: Readonly<Record<Pix2texState, SettingsTabStatus>> = {
  working: { text: "Installed and working", tone: "ok" },
  installed: { text: "Installed — not tested yet", tone: "idle" },
  failed: { text: "Installed, failed its test", tone: "error" },
  missing: { text: "Not installed", tone: "idle" },
  unsupported: { text: "Not supported on this machine", tone: "idle" },
  installing: { text: "Installing…", tone: "idle" },
};

/** A method's switch that stores one flag of the settings. */
function methodSwitch(id: string, label: string, send: AiSend, last: () => AiSettingsSnapshot | undefined, write: (s: AiSettings, on: boolean) => AiSettings): HTMLInputElement {
  const control = renderSwitch(id, (checked) => { const ai = last(); if (ai) send({ op: "setSettings", settings: write(ai.settings, checked) }); });
  control.setAttribute("aria-label", label);
  return control;
}

export function renderReadImagesCard(send: AiSend): AiCardView {
  let last: AiSettingsSnapshot | undefined;
  const get = (): AiSettingsSnapshot | undefined => last;
  const arxiv = methodSwitch("ai-read-arxiv", "Paper source (arXiv)", send, get, (s, on) => ({ ...s, readImages: { ...s.readImages, arxiv: on } }));
  const pix2tex = methodSwitch("ai-read-pix2tex", "pix2tex, on this machine", send, get, (s, on) => ({ ...s, readImages: { ...s.readImages, pix2tex: on } }));
  const useAi = methodSwitch("ai-read-ai", "My AI", send, get, (s, on) => ({ ...s, readImages: { ...s.readImages, ai: on } }));
  const arxivRow = renderSettingRow({ label: "1. Paper source (arXiv)", labelFor: arxiv.id, description: "Used when the paper has an arXiv source." }, arxiv);

  const pixState = renderStatusLine();
  const pixResult = renderLiveLine();
  const pixTest = renderAiButton("Test", "play");
  pixTest.setAttribute("aria-label", "Test pix2tex");
  pixTest.addEventListener("click", () => send({ op: "test", target: "readImages.pix2tex" }));
  const install = renderAiButton("Install (about 400 MB)", "download");
  install.addEventListener("click", () => send({ op: "installPix2tex" }));
  const pixRow = renderSettingRow({
    label: "2. pix2tex, on this machine", labelFor: pix2tex.id, description: "Equations only.", after: [pixState.element, pixResult.element],
  }, renderElement("div", { class: "settings-actions" }, pixTest, install, pix2tex));

  const pick = renderAiPick({
    id: "ai-read", send, target: "readImages.ai", defaults: AI_DEFAULT_VISION_MODELS,
    read: (s) => ({ ...(s.readImages.connectionId ? { connectionId: s.readImages.connectionId } : {}), ...(s.readImages.model ? { model: s.readImages.model } : {}) }),
    write: (s, chosen) => {
      const { connectionId: _c, model: _m, ...rest } = s.readImages;
      return { ...s, readImages: { ...rest, ...chosen } };
    },
  });
  const aiRow = renderSettingRow({
    label: "3. My AI", labelFor: useAi.id, description: "A connection and a vision model; the image is sent to that connection.", after: [pick.element],
  }, useAi);

  const element = renderSettingsSection({
    title: "Read equations and tables from images",
    description: "LabShelf tries these in order, from the most private and free to the one that sends the image out. The order is fixed; only the switches change. Tables skip pix2tex, which reads only equations.",
  }, arxivRow, pixRow, aiRow);

  return {
    element,
    show(ai) {
      last = ai;
      const images = ai.settings.readImages;
      arxiv.checked = images.arxiv;
      pix2tex.checked = images.pix2tex;
      useAi.checked = images.ai;
      pixRow.hidden = ai.pix2tex === undefined;
      const state = ai.pix2tex?.state;
      if (state) pixState.show(ai.pix2tex?.detail ? { ...PIX2TEX_TEXT[state], text: `${PIX2TEX_TEXT[state].text} · ${ai.pix2tex.detail}` } : PIX2TEX_TEXT[state]);
      pixTest.hidden = state !== "installed" && state !== "working" && state !== "failed";
      install.hidden = state !== "missing";
      pixResult.show(ai.tests["readImages.pix2tex"]);
      pick.show(ai);
      pick.setEnabled(images.ai);
    },
  };
}

const GLOSSARY_MODES: ReadonlyArray<readonly [GlossaryMode, string]> = [["off", "Off"], ["demand", "On demand"], ["auto", "Automatic"]];

export function renderGlossaryCard(send: AiSend): AiCardView {
  let last: AiSettingsSnapshot | undefined;
  const modeLabelId = "ai-glossary-mode-label";
  const { group, radios } = renderRadioGroup(modeLabelId, GLOSSARY_MODES, (value, button) => {
    if (last && button.getAttribute("aria-checked") !== "true") send({ op: "setSettings", settings: { ...last.settings, glossary: { ...last.settings.glossary, mode: value } } });
  });
  const pick = renderAiPick({
    id: "ai-glossary", send, target: "glossary", defaults: AI_DEFAULT_VISION_MODELS,
    read: (s) => ({ ...(s.glossary.connectionId ? { connectionId: s.glossary.connectionId } : {}), ...(s.glossary.model ? { model: s.glossary.model } : {}) }),
    write: (s, chosen) => {
      const { connectionId: _c, model: _m, ...rest } = s.glossary;
      return { ...s, glossary: { ...rest, ...chosen } };
    },
  });
  const sends = renderWarning();
  const modeRow = renderSettingRow({
    label: "Glossary with AI", labelId: modeLabelId,
    description: "On demand uses AI only when you ask; Automatic uses it on its own. Off never sends a glossary out.",
    after: [pick.element, sends.element],
  }, group);
  const element = renderSettingsSection({ title: "Glossary", description: "Generate or refine paper glossaries with AI. Glossaries are always built locally first." }, modeRow);

  return {
    element,
    show(ai) {
      last = ai;
      const mode = ai.settings.glossary.mode;
      for (const radio of radios) {
        const on = radio.dataset["value"] === mode;
        radio.setAttribute("aria-checked", String(on));
        radio.tabIndex = on ? 0 : -1;
      }
      const used = pick.show(ai);
      pick.setEnabled(mode !== "off");
      sends.show(mode !== "off" && used.connection && !used.reason && !isLocalConnection(used.connection)
        ? `The glossary's sentences are sent to ${used.connection.name}.` : undefined);
    },
  };
}

const METHODS: ReadonlyArray<readonly [SimilarMethod, string]> = [["words", "Word matching, built in"], ["connection", "Embedding model from a connection"]];

export function renderSimilarCard(send: AiSend): AiCardView {
  let last: AiSettingsSnapshot | undefined;
  const save = (write: (s: AiSettings) => AiSettings): void => { if (last) send({ op: "setSettings", settings: write(last.settings) }); };
  const indexSwitch = renderSwitch("ai-similar-index", (checked) => send({ op: "setIndexEnabled", enabled: checked }));
  const indexRow = renderSettingRow({ label: "Index paper text", labelFor: indexSwitch.id, description: "Index the text of your papers so the Related tab can list similar ones." }, indexSwitch);

  const methodLabelId = "ai-similar-method-label";
  const { group, radios } = renderRadioGroup(methodLabelId, METHODS, (value, button) => {
    if (button.getAttribute("aria-checked") !== "true") save((s) => ({ ...s, similar: { ...s.similar, method: value } }));
  });
  const blocked = renderElement("p", { class: "setting-off-hint", text: "Off while Local only is on: add a connection to a local server to use an embedding model." });
  const pick = renderAiPick({
    id: "ai-similar", send, target: "similar", defaults: AI_DEFAULT_EMBEDDING_MODELS,
    read: (s) => ({ ...(s.similar.connectionId ? { connectionId: s.similar.connectionId } : {}), ...(s.similar.model ? { model: s.similar.model } : {}) }),
    write: (s, chosen) => {
      const { connectionId: _c, model: _m, ...rest } = s.similar;
      return { ...s, similar: { ...rest, ...chosen } };
    },
  });
  const sends = renderWarning();
  const methodRow = renderSettingRow({
    label: "Method", labelId: methodLabelId, description: "Changing the model rebuilds the whole index.", after: [blocked, pick.element, sends.element],
  }, group);

  const count = renderElement("input", {
    id: "ai-similar-count", class: "ls-input st-input st-input-number", type: "number", min: SIMILAR_COUNT_MIN, max: SIMILAR_COUNT_MAX,
  });
  const countError = renderElement("p", { class: "st-error", role: "alert", text: "" });
  countError.hidden = true;
  count.addEventListener("input", () => { countError.hidden = true; });
  count.addEventListener("change", () => {
    const value = Number(count.value.trim());
    if (count.value.trim() === "" || !Number.isInteger(value) || value < SIMILAR_COUNT_MIN || value > SIMILAR_COUNT_MAX) {
      countError.textContent = `Enter a number from ${SIMILAR_COUNT_MIN} to ${SIMILAR_COUNT_MAX}.`;
      countError.hidden = false;
      count.value = String(last?.settings.similar.count ?? "");
      return;
    }
    save((s) => ({ ...s, similar: { ...s.similar, count: value } }));
  });
  count.addEventListener("keydown", (event) => { if (event.key === "Enter") count.blur(); });
  const countRow = renderSettingRow({ label: "Papers to list", labelFor: count.id, description: "How many papers the Related tab lists.", after: [countError] }, count);

  const indexLine = renderStatusLine();
  const rebuild = renderAiButton("Rebuild", "refresh");
  rebuild.setAttribute("aria-label", "Rebuild the index");
  rebuild.addEventListener("click", () => send({ op: "rebuildIndex" }));
  const infoRow = renderSettingRow({ label: "Index", description: "Index every paper again, e.g. after importing many at once.", after: [indexLine.element] }, rebuild);

  const element = renderSettingsSection({ title: "Similar papers", description: "How the Related tab finds papers similar to the open one. It runs on this computer unless you pick a connection." },
    indexRow, methodRow, countRow, infoRow);
  let storedCount = "";

  return {
    element,
    show(ai) {
      last = ai;
      const similar = ai.settings.similar;
      indexSwitch.checked = ai.index?.enabled === true;
      const noLocal = ai.settings.localOnly && !ai.settings.connections.some(isLocalConnection);
      for (const radio of radios) {
        const on = radio.dataset["value"] === similar.method;
        radio.setAttribute("aria-checked", String(on));
        radio.tabIndex = on ? 0 : -1;
        radio.disabled = radio.dataset["value"] === "connection" && noLocal && !on;
      }
      blocked.hidden = !noLocal;
      const byConnection = similar.method === "connection";
      pick.element.hidden = !byConnection;
      const used = pick.show(ai);
      sends.show(byConnection && used.connection && !used.reason && !isLocalConnection(used.connection)
        ? `Indexing sends the text of every paper to ${used.connection.name}.` : undefined);
      const text = String(similar.count);
      if (document.activeElement !== count || count.value === storedCount) count.value = text;
      storedCount = text;
      const info = ai.index?.info;
      indexLine.show(info ? { text: `${info.papers} papers · ${formatBytes(info.bytes)} · ${info.model}`, tone: "idle" } : { text: "Not built yet", tone: "idle" });
      const rebuilding = ai.index?.rebuilding === true;
      setButtonText(rebuild, rebuilding ? "Rebuilding…" : "Rebuild");
      rebuild.disabled = rebuilding;
    },
  };
}
