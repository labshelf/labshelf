// Reads and checks the edits and assets the deck tools take, refusing a bad one with a sentence that names the argument.
import { isRecord } from "../../guards/index.js";
import { checkRelativePath } from "../../path/index.js";
import { ToolRefusal, type ToolArgs } from "../../mcp/index.js";
import type { DeckEdit } from "../index.js";

const MAX_ASSET_BYTES = 5242880;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const RESERVED_FILES = new Set(["deck.html", "theme.css"]);

export interface DeckAsset { path: string; data: Buffer }

export function optionalEdits(args: ToolArgs): DeckEdit[] | undefined {
  const value = args["edits"];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every(isRecord)) throw new ToolRefusal("The argument edits must be an array of edit objects.");
  return value as unknown as DeckEdit[];
}

function decodeAsset(path: string, base64: string): Buffer {
  const compact = base64.replace(/\s+/g, "");
  if (!BASE64.test(compact) || compact.length % 4 === 1) throw new ToolRefusal(`Asset ${path} is not valid base64.`);
  const data = Buffer.from(compact, "base64");
  if (data.length > MAX_ASSET_BYTES) throw new ToolRefusal(`Asset ${path} is larger than 5 MB.`);
  return data;
}

export function optionalAssets(args: ToolArgs): DeckAsset[] | undefined {
  const value = args["assets"];
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new ToolRefusal("The argument assets must be an array of {path, base64}.");
  return value.map((entry): DeckAsset => {
    if (!isRecord(entry) || typeof entry["path"] !== "string" || typeof entry["base64"] !== "string") {
      throw new ToolRefusal("The argument assets must be an array of {path, base64}.");
    }
    const path = entry["path"];
    const problem = checkRelativePath(path);
    if (problem !== undefined) throw new ToolRefusal(`Asset path ${path} ${problem}.`);
    if (RESERVED_FILES.has(path)) throw new ToolRefusal(`Asset path ${path} is a file the deck tools write themselves.`);
    return { path, data: decodeAsset(path, entry["base64"]) };
  });
}
