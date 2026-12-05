// Decides what follows a user add for the glossary AI: nothing, a question naming the keyed connections, or a run without asking.
import type { AiConnection, AiSettings } from "../../ai/aiSettings.js";

export type GlossaryOffer =
  | { readonly kind: "none" }
  | { readonly kind: "ask"; readonly connections: readonly AiConnection[] }
  | { readonly kind: "auto"; readonly connection: AiConnection };

/**
 * @param keyed the connections with a key that the settings allow, in settings order
 * @returns none without papers, with mode off or no keyed connection; ask with the keyed connections (the picked one
 *   first) in demand mode; auto with the picked connection when keyed, else the first keyed one
 */
export function decideGlossaryOffer(settings: AiSettings, keyed: readonly AiConnection[], paperIds: readonly string[]): GlossaryOffer {
  if (paperIds.length === 0 || settings.glossary.mode === "off" || keyed.length === 0) { return { kind: "none" }; }
  const picked = keyed.find((connection) => connection.id === settings.glossary.connectionId);
  if (settings.glossary.mode === "auto") { return { kind: "auto", connection: picked ?? keyed[0]! }; }
  return { kind: "ask", connections: picked ? [picked, ...keyed.filter((connection) => connection !== picked)] : [...keyed] };
}
