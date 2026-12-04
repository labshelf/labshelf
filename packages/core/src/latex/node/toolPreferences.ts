// Reads and writes the per-machine choice of each tool's copy (Automatic, System or LabShelf) in the shared tools folder, so every LabShelf app on this computer agrees.
// CONTRACT: documents/contracts/managed-tools.md#preferences
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { isToolPreference, TOOL_IDS, type ToolId, type ToolPreference } from "../../tools/toolsModel.js";

export const TOOL_PREFERENCES_FILE = "preferences.json";

export type ToolPreferences = Record<ToolId, ToolPreference>;

const automaticForAll = (): ToolPreferences => Object.fromEntries(TOOL_IDS.map((id) => [id, "automatic"])) as ToolPreferences;

/** Every tool's choice; a missing or unreadable file, or an unknown value, reads as Automatic. */
export async function readToolPreferences(toolsDir: string): Promise<ToolPreferences> {
  const preferences = automaticForAll();
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(join(toolsDir, TOOL_PREFERENCES_FILE), "utf8"));
  } catch {
    return preferences;
  }
  const tools = typeof parsed === "object" && parsed !== null ? (parsed as { tools?: unknown }).tools : undefined;
  if (typeof tools !== "object" || tools === null) return preferences;
  for (const id of TOOL_IDS) {
    const value = (tools as Record<string, unknown>)[id];
    if (isToolPreference(value)) preferences[id] = value;
  }
  return preferences;
}

export async function readToolPreference(toolsDir: string, id: ToolId): Promise<ToolPreference> {
  return (await readToolPreferences(toolsDir))[id];
}

/** Stores one tool's choice; the file is replaced whole through a rename, so a reader never sees half of it. */
export async function writeToolPreference(toolsDir: string, id: ToolId, preference: ToolPreference): Promise<void> {
  const next = { ...(await readToolPreferences(toolsDir)), [id]: preference };
  const tools = Object.fromEntries(Object.entries(next).filter(([, value]) => value !== "automatic"));
  await mkdir(toolsDir, { recursive: true });
  const file = join(toolsDir, TOOL_PREFERENCES_FILE);
  const temp = `${file}.${process.pid}-${Date.now()}.tmp`;
  await writeFile(temp, `${JSON.stringify({ version: 1, tools }, null, 2)}\n`);
  await rename(temp, file);
}
