// The capture popup's AI glossary offer after a save (Use AI / Not now / Don't ask again, a pick of the keyed connections when there are
// several; Automatic records without asking) and the pending-intent store it writes: the reader reads the intent on the paper's first open,
// builds the glossary and refines it with the intent's connection. Nothing runs in the service worker.
import { decideGlossaryOffer, listKeyedConnections, type AiConnection, type AiCredentialStore, type AiSettings } from "@labshelf/core";
import { bx } from "../platform";

/** The pending intents, a map of paper id to the connection picked and when. */
const GLOSSARY_INTENTS_KEY = "labshelf.glossary.pendingIntents";
/** Set once the person has seen what the glossary AI sends. */
export const GLOSSARY_AI_NOTICE_KEY = "labshelf.glossary.aiNoticeShown";

/** The slice of `bx.storage.local` the offer and the intents use. */
export interface GlossaryStorage {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

interface GlossaryIntent { readonly connectionId: string; readonly at: number }

export interface GlossaryIntentStore {
  read(paperId: string): Promise<GlossaryIntent | undefined>;
  record(paperId: string, connectionId: string, at: number): Promise<void>;
  clear(paperId: string): Promise<void>;
}

const localStorageArea = (): GlossaryStorage => ({
  get: async (key) => (await bx.storage.local.get(key)) as Record<string, unknown>,
  set: (items) => bx.storage.local.set(items),
});

function isIntent(value: unknown): value is GlossaryIntent {
  const fields = value as Partial<GlossaryIntent> | null;
  return typeof fields === "object" && fields !== null && typeof fields.connectionId === "string" && typeof fields.at === "number";
}

/** The pending intents over `storage` (default `bx.storage.local`). */
export function createGlossaryIntentStore(storage: GlossaryStorage = localStorageArea()): GlossaryIntentStore {
  const readAll = async (): Promise<Record<string, GlossaryIntent>> => {
    const raw = (await storage.get(GLOSSARY_INTENTS_KEY))[GLOSSARY_INTENTS_KEY];
    if (typeof raw !== "object" || raw === null) { return {}; }
    return Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, GlossaryIntent] => isIntent(entry[1])));
  };
  return {
    async read(paperId) { return (await readAll())[paperId]; },
    async record(paperId, connectionId, at) {
      await storage.set({ [GLOSSARY_INTENTS_KEY]: { ...(await readAll()), [paperId]: { connectionId, at } } });
    },
    async clear(paperId) {
      const all = await readAll();
      if (!(paperId in all)) { return; }
      delete all[paperId];
      await storage.set({ [GLOSSARY_INTENTS_KEY]: all });
    },
  };
}

export interface GlossaryOfferDeps {
  /** The AI settings: read before the offer, written by Don't ask again. */
  ai: { read(): Promise<AiSettings>; write(settings: AiSettings): Promise<void>; credentials: AiCredentialStore };
  /** Holds the intents and the first-use notice flag; default `bx.storage.local`. */
  storage?: GlossaryStorage;
  now?: () => number;
}

export type GlossaryOfferOutcome = "none" | "auto" | "use" | "notNow" | "off";

const OFFER_CLASS = "pp-glossary-offer";

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) { node.textContent = text; }
  return node;
}

/** Shows, once ever, what the glossary AI sends and to which connection. */
async function showFirstUseNotice(storage: GlossaryStorage, box: HTMLElement, connection: AiConnection): Promise<void> {
  if ((await storage.get(GLOSSARY_AI_NOTICE_KEY))[GLOSSARY_AI_NOTICE_KEY] === true) { return; }
  box.replaceChildren(element("div", "pp-status-detail",
    `When you open the paper, its candidate sentences and symbols are sent to the connection "${connection.name}". The PDF itself is never sent.`));
  await storage.set({ [GLOSSARY_AI_NOTICE_KEY]: true });
}

/**
 * Offers the AI glossary for a paper just saved from the popup, inside `container`. In On demand mode it asks; Use AI records a pending intent
 * with the picked connection, Not now records nothing, Don't ask again sets the glossary mode off. Automatic records the intent without asking.
 * Mode Off or no keyed connection shows nothing.
 * @returns what happened, once the person chose (or at once when nothing is asked)
 */
export async function offerGlossaryAiInPopup(deps: GlossaryOfferDeps, container: HTMLElement, paperId: string): Promise<GlossaryOfferOutcome> {
  const settings = await deps.ai.read();
  const offer = decideGlossaryOffer(settings, await listKeyedConnections(settings, deps.ai.credentials), [paperId]);
  if (offer.kind === "none") { return "none"; }
  const storage = deps.storage ?? localStorageArea();
  const intents = createGlossaryIntentStore(storage);
  const now = deps.now ?? Date.now;
  // A second save in the same popup replaces the first offer.
  container.querySelector(`.${OFFER_CLASS}`)?.remove();
  const box = element("div", OFFER_CLASS);
  container.append(box);
  const use = async (connection: AiConnection): Promise<void> => {
    await intents.record(paperId, connection.id, now());
    box.replaceChildren();
    await showFirstUseNotice(storage, box, connection);
    if (!box.hasChildNodes()) { box.remove(); }
  };
  if (offer.kind === "auto") {
    await use(offer.connection);
    return "auto";
  }

  const { connections } = offer;
  const question = element("div", "pp-status-detail", "Generate this paper's glossary with AI?");
  const select = connections.length > 1 ? element("select", "pp-glossary-connection") : undefined;
  if (select) {
    select.setAttribute("aria-label", "AI connection");
    for (const connection of connections) {
      const option = element("option", "", connection.name);
      option.value = connection.id;
      select.append(option);
    }
  }
  const actions = element("div", "pp-status-actions");
  const useButton = element("button", "ls-btn ls-btn-primary", "Use AI");
  const notNow = element("button", "ls-btn", "Not now");
  const dontAsk = element("button", "ls-btn", "Don't ask again");
  for (const button of [useButton, notNow, dontAsk]) { button.type = "button"; }
  actions.append(useButton, notNow, dontAsk);
  box.append(question, ...(select ? [select] : []), actions);

  return new Promise<GlossaryOfferOutcome>((resolve, reject) => {
    const settle = (run: () => Promise<GlossaryOfferOutcome>): void => {
      for (const button of [useButton, notNow, dontAsk]) { button.disabled = true; }
      run().then(resolve, reject);
    };
    useButton.addEventListener("click", () => settle(async () => {
      const picked = connections.find((connection) => connection.id === select?.value) ?? connections[0]!;
      await use(picked);
      return "use";
    }));
    notNow.addEventListener("click", () => settle(async () => { box.remove(); return "notNow"; }));
    dontAsk.addEventListener("click", () => settle(async () => {
      const current = await deps.ai.read();
      await deps.ai.write({ ...current, glossary: { ...current.glossary, mode: "off" } });
      box.remove();
      return "off";
    }));
  });
}
