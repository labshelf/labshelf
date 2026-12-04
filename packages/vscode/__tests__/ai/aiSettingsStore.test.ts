// The AI settings store keeps the settings in global state, the keys in SecretStorage by connection id (legacy names for anthropic and openai), and turns legacy keys into connections.
import { DEFAULT_AI_SETTINGS, type AiSettings } from "@labshelf/core";
import { AI_SETTINGS_KEY, aiSecretName, createAiSettingsStore } from "../../src/ai/aiSettingsStore.js";

function fakeContext() {
  const state = new Map<string, unknown>();
  const secrets = new Map<string, string>();
  const secretListeners: Array<(event: { key: string }) => void> = [];
  return {
    state, secrets,
    globalState: { get: (key: string) => state.get(key), update: async (key: string, value: unknown) => { state.set(key, value); } },
    secretsApi: {
      get: async (key: string) => secrets.get(key),
      store: async (key: string, value: string) => { secrets.set(key, value); secretListeners.forEach((l) => l({ key })); },
      delete: async (key: string) => { secrets.delete(key); secretListeners.forEach((l) => l({ key })); },
      onDidChange: (listener: (event: { key: string }) => void) => { secretListeners.push(listener); return { dispose: () => undefined }; },
    },
  };
}

function storeOf(fake: ReturnType<typeof fakeContext>) {
  return createAiSettingsStore({ globalState: fake.globalState, secrets: fake.secretsApi } as never);
}

describe("aiSecretName", () => {
  it("keeps the legacy names for anthropic and openai and names other connections by id", () => {
    expect(aiSecretName("anthropic")).toBe("labshelf.ai.anthropicKey");
    expect(aiSecretName("openai")).toBe("labshelf.ai.openaiKey");
    expect(aiSecretName("custom-2")).toBe("labshelf.ai.key.custom-2");
  });
});

describe("createAiSettingsStore", () => {
  it("reads defaults, and a connection for each legacy key", async () => {
    const fake = fakeContext();
    fake.secrets.set("labshelf.ai.openaiKey", "sk-x");
    const settings = await storeOf(fake).read();
    expect(settings.connections).toEqual([{ id: "openai", provider: "openai", name: "OpenAI" }]);
    expect(settings.readImages).toEqual(DEFAULT_AI_SETTINGS.readImages);
  });

  it("writes normalized settings to global state and fires a change; keys go to secrets by connection id", async () => {
    const fake = fakeContext();
    const store = storeOf(fake);
    const changes = jest.fn();
    store.onDidChange(changes);
    const settings: AiSettings = { ...DEFAULT_AI_SETTINGS, connections: [{ id: "custom", provider: "custom", name: "Ollama", baseUrl: "http://localhost:11434/v1/" }] };
    await store.write(settings);
    expect((fake.state.get(AI_SETTINGS_KEY) as AiSettings).connections[0]!.baseUrl).toBe("http://localhost:11434/v1");
    expect(changes).toHaveBeenCalled();

    await store.credentials.set("custom", "secret");
    expect(fake.secrets.get("labshelf.ai.key.custom")).toBe("secret");
    expect((await store.view()).keys).toEqual(["custom"]);
    expect(store.cached().keys).toEqual(["custom"]);
    expect(JSON.stringify(fake.state.get(AI_SETTINGS_KEY))).not.toContain("secret");
  });
});
