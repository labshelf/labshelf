/** Verifies the AI offer after a user add: none without papers, with mode off or without a keyed connection; ask in demand mode; auto with the picked connection. */
import { DEFAULT_AI_SETTINGS, type AiConnection, type AiSettings } from "../../../src/ai/aiSettings";
import { decideGlossaryOffer } from "../../../src/glossary/ai/offer";

const C1: AiConnection = { id: "c1", provider: "anthropic", name: "Anthropic" };
const C2: AiConnection = { id: "c2", provider: "openai", name: "OpenAI" };

const settings = (glossary: AiSettings["glossary"]): AiSettings => ({ ...DEFAULT_AI_SETTINGS, connections: [C1, C2], glossary });

describe("decideGlossaryOffer", () => {
  it("gives none without papers, with mode off or without a keyed connection", () => {
    expect(decideGlossaryOffer(settings({ mode: "demand" }), [C1], [])).toEqual({ kind: "none" });
    expect(decideGlossaryOffer(settings({ mode: "off" }), [C1, C2], ["a"])).toEqual({ kind: "none" });
    expect(decideGlossaryOffer(settings({ mode: "auto" }), [], ["a"])).toEqual({ kind: "none" });
    expect(decideGlossaryOffer(settings({ mode: "demand" }), [], ["a"])).toEqual({ kind: "none" });
  });

  it("asks with every keyed connection in demand mode, the picked one first", () => {
    expect(decideGlossaryOffer(settings({ mode: "demand" }), [C1, C2], ["a", "b"])).toEqual({ kind: "ask", connections: [C1, C2] });
    expect(decideGlossaryOffer(settings({ mode: "demand", connectionId: "c2" }), [C1, C2], ["a"])).toEqual({ kind: "ask", connections: [C2, C1] });
    expect(decideGlossaryOffer(settings({ mode: "demand", connectionId: "gone" }), [C1, C2], ["a"])).toEqual({ kind: "ask", connections: [C1, C2] });
  });

  it("runs automatically with the picked connection when keyed, else the first keyed one", () => {
    expect(decideGlossaryOffer(settings({ mode: "auto", connectionId: "c2" }), [C1, C2], ["a"])).toEqual({ kind: "auto", connection: C2 });
    expect(decideGlossaryOffer(settings({ mode: "auto", connectionId: "c2" }), [C1], ["a"])).toEqual({ kind: "auto", connection: C1 });
    expect(decideGlossaryOffer(settings({ mode: "auto" }), [C2, C1], ["a"])).toEqual({ kind: "auto", connection: C2 });
  });
});
