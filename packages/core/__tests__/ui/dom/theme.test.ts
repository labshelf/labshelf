/**
 * Tests the storage-free theme functions: resolving auto, cycling the preference and following VS Code's theme kind.
 */
import { deriveNextThemePref, followVscodeTheme, resolveTheme, vscodeThemeOf } from "../../../src/ui/dom/theme";

describe("deriveNextThemePref", () => {
  it("cycles auto, light, dark, then back to auto", () => {
    expect(deriveNextThemePref("auto")).toBe("light");
    expect(deriveNextThemePref("light")).toBe("dark");
    expect(deriveNextThemePref("dark")).toBe("auto");
  });
});

describe("resolveTheme", () => {
  const g = globalThis as unknown as { window?: unknown };
  const original = g.window;
  afterEach(() => { g.window = original; });

  function stubOsScheme(light: boolean): void {
    g.window = { matchMedia: (q: string) => ({ matches: q.includes("light") && light }) };
  }

  it("returns a pinned preference without reading the OS", () => {
    g.window = undefined;
    expect(resolveTheme("light")).toBe("light");
    expect(resolveTheme("dark")).toBe("dark");
  });
  it("follows the OS colour scheme for auto", () => {
    stubOsScheme(true);
    expect(resolveTheme("auto")).toBe("light");
    stubOsScheme(false);
    expect(resolveTheme("auto")).toBe("dark");
  });
});

describe("followVscodeTheme", () => {
  type Callback = () => void;
  const g = globalThis as unknown as { MutationObserver?: unknown };
  const original = g.MutationObserver;
  let observers: { callback: Callback; disconnected: boolean }[] = [];
  beforeEach(() => {
    observers = [];
    g.MutationObserver = class {
      private readonly entry: { callback: Callback; disconnected: boolean };
      constructor(callback: Callback) { this.entry = { callback, disconnected: false }; observers.push(this.entry); }
      observe(): void { /* the test fires the callback itself */ }
      disconnect(): void { this.entry.disconnected = true; }
    };
  });
  afterEach(() => { g.MutationObserver = original; });

  it("reads the theme kind from VS Code's body class", () => {
    expect(vscodeThemeOf("vscode-light")).toBe("light");
    expect(vscodeThemeOf("vscode-body vscode-high-contrast-light")).toBe("light");
    expect(vscodeThemeOf("vscode-dark")).toBe("dark");
    expect(vscodeThemeOf("vscode-high-contrast")).toBe("dark");
    expect(vscodeThemeOf("")).toBe("dark");
  });

  it("sets <html data-theme> at once and follows a theme change until stopped", () => {
    const root = { dataset: {} as Record<string, string> };
    const body = { className: "vscode-light" };
    const stop = followVscodeTheme({ documentElement: root, body } as unknown as Document);
    expect(root.dataset["theme"]).toBe("light");
    body.className = "vscode-dark";
    observers[0]!.callback();
    expect(root.dataset["theme"]).toBe("dark");
    stop();
    expect(observers[0]!.disconnected).toBe(true);
  });
});
