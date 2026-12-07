// Fakes for the Helper's per-user registration tests: an in-memory file system and recording command and registry runners.
import type { RegistryRunner } from "@labshelf/core/nativeHost/node";
import type { CommandRunner, RegistrationDeps, RegistrationFs } from "../../../src/helper/nativeHost/loginItem";

export interface FakeFile { text: string; mode: number | undefined }

export function createFakeFs(): RegistrationFs & { files: Map<string, FakeFile> } {
  const files = new Map<string, FakeFile>();
  const missing = (file: string): Error => Object.assign(new Error(`ENOENT: ${file}`), { code: "ENOENT" });
  return {
    files,
    mkdir: async () => undefined,
    writeFile: async (file, text, options) => { files.set(file, { text, mode: options?.mode }); },
    readFile: async (file) => {
      const entry = files.get(file);
      if (!entry) throw missing(file);
      return entry.text;
    },
    rm: async (target) => {
      for (const key of [...files.keys()]) if (key === target || key.startsWith(`${target}/`)) files.delete(key);
    },
  };
}

export interface FakeRun { file: string; args: readonly string[] }

export function createFakeRunner(exitCode = 0): CommandRunner & { runs: FakeRun[] } {
  const runs: FakeRun[] = [];
  const run = async (file: string, args: readonly string[]) => {
    runs.push({ file, args });
    return { exitCode, stdout: "", stderr: "" };
  };
  return Object.assign(run, { runs });
}

/** A `reg` stand-in that keeps HKCU values in a map keyed `<key>\\<value name>` ("(Default)" for /ve). */
export function createFakeRegistry(): RegistryRunner & { values: Map<string, string>; calls: (readonly string[])[] } {
  const values = new Map<string, string>();
  const calls: (readonly string[])[] = [];
  const nameOf = (args: readonly string[]): string | undefined => {
    if (args.includes("/ve")) return "(Default)";
    const at = args.indexOf("/v");
    return at >= 0 ? args[at + 1] : undefined;
  };
  const runner = async (args: readonly string[]) => {
    calls.push(args);
    const [verb, key = ""] = args;
    const name = nameOf(args);
    if (verb === "add") {
      const at = args.indexOf("/d");
      values.set(`${key}\\${name ?? "(Default)"}`, at >= 0 ? args[at + 1] ?? "" : "");
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    if (verb === "query") {
      const hits = [...values.entries()].filter(([k]) => (name ? k === `${key}\\${name}` : k.startsWith(`${key}\\`)));
      if (hits.length === 0) return { exitCode: 1, stdout: "", stderr: "ERROR: The system was unable to find the specified registry key or value." };
      return { exitCode: 0, stdout: `\r\n${key}\r\n${hits.map(([k, v]) => `    ${k.slice(key.length + 1)}    REG_SZ    ${v}`).join("\r\n")}\r\n`, stderr: "" };
    }
    if (verb === "delete") {
      const before = values.size;
      for (const k of [...values.keys()]) {
        if (name ? k === `${key}\\${name}` : k.startsWith(`${key}\\`)) values.delete(k);
      }
      return before === values.size ? { exitCode: 1, stdout: "", stderr: "ERROR: not found" } : { exitCode: 0, stdout: "", stderr: "" };
    }
    return { exitCode: 1, stdout: "", stderr: `unexpected reg ${verb}` };
  };
  return Object.assign(runner, { values, calls });
}

export function fakeDeps(home: string): RegistrationDeps & { fs: ReturnType<typeof createFakeFs>; run: ReturnType<typeof createFakeRunner> } {
  return { fs: createFakeFs(), run: createFakeRunner(), dataHome: `${home}/.local/share`, uid: 501 };
}
