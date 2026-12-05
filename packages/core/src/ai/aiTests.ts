// The AI settings' Test buttons: check a connection, read the sample equation with the Read images AI method or pix2tex, ask the glossary's model
// for a tiny JSON answer, embed two texts.
// Each returns a status in plain words for the card; none throws, and no message carries a key.
import { cleanLatexReply, EQUATION_ASK } from "../equations/aiVisionSource.js";
import { base64ToBytes } from "../encoding/base64.js";
import type { SettingsTabStatus } from "../settingsTab/settingsTab.js";
import { AI_UNUSABLE_TEXT, AiRequestError, askAiText, askAiVision, embedAiTexts, listAiModels, redactAiKey, resolveAiUseWithKeys, type AiFetch } from "./aiClient.js";
import { isPlausibleSampleLatex, SAMPLE_EQUATION_PNG_BASE64 } from "./aiSamples.js";
import { AI_DEFAULT_EMBEDDING_MODELS, AI_DEFAULT_VISION_MODELS, isLocalConnection, type AiConnection, type AiSettings } from "./aiSettings.js";
import type { AiCredentialStore } from "./credentials.js";

const SHOWN_REPLY_CHARS = 80;
const EMBED_SAMPLES = ["Equations of motion of a simple pendulum.", "A survey of graph neural networks."];

/** The sample equation's PNG, for a host that runs its own reader on it. */
export function sampleEquationPng(): Uint8Array {
  return base64ToBytes(SAMPLE_EQUATION_PNG_BASE64);
}

const ok = (text: string): SettingsTabStatus => ({ text, tone: "ok" });
const failed = (text: string): SettingsTabStatus => ({ text, tone: "error" });

function shorten(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat === "") return "(no text)";
  return flat.length > SHOWN_REPLY_CHARS ? `${flat.slice(0, SHOWN_REPLY_CHARS)}…` : flat;
}

/** A failure in words: the HTTP status and the server's message, or the error's own message; the key redacted. */
function describeFailure(error: unknown, key: string | undefined): SettingsTabStatus {
  if (error instanceof AiRequestError && error.status !== undefined) {
    return failed(`Did not work · HTTP ${error.status}${error.detail ? `: ${shorten(error.detail)}` : ""}`);
  }
  const message = error instanceof AiRequestError && error.detail ? error.detail : error instanceof Error ? error.message : String(error);
  return failed(`Did not work · ${redactAiKey(message, key)}`);
}

/** Test connection: lists the models, which checks the key and URL and costs nothing. */
export async function testAiConnection(connection: AiConnection, key: string | undefined, fetch: AiFetch): Promise<{ status: SettingsTabStatus; models: string[] }> {
  if (!key && !isLocalConnection(connection)) return { status: failed(AI_UNUSABLE_TEXT.noKey), models: [] };
  try {
    const models = await listAiModels(connection, key, fetch);
    return { status: ok(`Works · ${models.length} ${models.length === 1 ? "model" : "models"}`), models };
  } catch (error) {
    return { status: describeFailure(error, key), models: [] };
  }
}

/** Test of the Read images AI method: the connection and model it would use read the sample equation (even while its switch is off). */
export async function testReadImagesAi(settings: AiSettings, credentials: AiCredentialStore, fetch: AiFetch): Promise<SettingsTabStatus> {
  const use = await resolveAiUseWithKeys(settings, settings.readImages, credentials, AI_DEFAULT_VISION_MODELS);
  if (typeof use === "string") return failed(AI_UNUSABLE_TEXT[use]);
  try {
    const latex = cleanLatexReply(await askAiVision(use.connection, use.key, use.model, sampleEquationPng(), EQUATION_ASK, fetch));
    return isPlausibleSampleLatex(latex) ? ok(`Read the sample: ${shorten(latex)}`) : failed(`The model answered, but not with the sample's LaTeX: ${shorten(latex)}`);
  } catch (error) {
    return describeFailure(error, use.key);
  }
}

const GLOSSARY_ASK = {
  system: "You answer with JSON only, without any other text.",
  prompt: 'Reply with this JSON object and nothing else: {"term":"glossary","ok":true}',
  maxTokens: 40,
};

/** The reply's JSON object, also when the model wraps it in a code fence or words; undefined when it holds none. */
function replyObject(reply: string): Record<string, unknown> | undefined {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start === -1 || end < start) return undefined;
  try {
    const value: unknown = JSON.parse(reply.slice(start, end + 1));
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

/** Test of the glossary's AI: the connection and model it would use answer a tiny prompt with JSON (even while its mode is Off). */
export async function testGlossaryAi(settings: AiSettings, credentials: AiCredentialStore, fetch: AiFetch): Promise<SettingsTabStatus> {
  const use = await resolveAiUseWithKeys(settings, settings.glossary, credentials, AI_DEFAULT_VISION_MODELS);
  if (typeof use === "string") return failed(AI_UNUSABLE_TEXT[use]);
  try {
    const reply = await askAiText(use.connection, use.key, use.model, GLOSSARY_ASK, fetch);
    return replyObject(reply)?.["ok"] === true ? ok(`Works · ${use.model}`) : failed(`The model answered, but not with the JSON asked for: ${shorten(reply)}`);
  } catch (error) {
    return describeFailure(error, use.key);
  }
}

/** Test of pix2tex: `read` runs it on the sample equation's PNG. */
export async function testPix2texReply(read: (png: Uint8Array) => Promise<string | undefined>): Promise<SettingsTabStatus> {
  try {
    const latex = await read(sampleEquationPng());
    if (latex === undefined || latex.trim() === "") return failed("pix2tex did not read the sample");
    return isPlausibleSampleLatex(latex) ? ok("Read the sample") : failed(`pix2tex answered, but not with the sample's LaTeX: ${shorten(latex)}`);
  } catch (error) {
    return failed(`pix2tex failed · ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Test of Similar papers' embedding model: the connection and model it would use embed two short texts. */
export async function testEmbedding(settings: AiSettings, credentials: AiCredentialStore, fetch: AiFetch): Promise<SettingsTabStatus> {
  const use = await resolveAiUseWithKeys(settings, settings.similar, credentials, AI_DEFAULT_EMBEDDING_MODELS);
  if (typeof use === "string") return failed(AI_UNUSABLE_TEXT[use]);
  try {
    const vectors = await embedAiTexts(use.connection, use.key, use.model, EMBED_SAMPLES, fetch);
    return ok(`Works · ${vectors[0]!.length} dimensions`);
  } catch (error) {
    return describeFailure(error, use.key);
  }
}
