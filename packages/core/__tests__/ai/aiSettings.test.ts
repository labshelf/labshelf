// The AI settings: the glossary part is normalized on read.
import { DEFAULT_AI_SETTINGS, normalizeAiSettings } from "../../src/ai/aiSettings";

describe("normalizeAiSettings glossary", () => {
  const connections = [{ id: "openai", provider: "openai" }];

  it("gives mode demand for old, missing or malformed settings", () => {
    expect(DEFAULT_AI_SETTINGS.glossary).toEqual({ mode: "demand" });
    expect(normalizeAiSettings({ connections }).glossary).toEqual({ mode: "demand" });
    expect(normalizeAiSettings(undefined).glossary).toEqual({ mode: "demand" });
    expect(normalizeAiSettings({ glossary: "auto" }).glossary).toEqual({ mode: "demand" });
    expect(normalizeAiSettings({ glossary: { mode: "sometimes" } }).glossary).toEqual({ mode: "demand" });
  });

  it("keeps a valid mode, connection id and model", () => {
    expect(normalizeAiSettings({ connections, glossary: { mode: "auto", connectionId: "openai", model: " gpt-mini " } }).glossary)
      .toEqual({ mode: "auto", connectionId: "openai", model: "gpt-mini" });
    expect(normalizeAiSettings({ glossary: { mode: "off" } }).glossary).toEqual({ mode: "off" });
  });

  it("drops the connection id of a removed connection", () => {
    expect(normalizeAiSettings({ connections, glossary: { mode: "auto", connectionId: "gone" } }).glossary).toEqual({ mode: "auto" });
  });
});
