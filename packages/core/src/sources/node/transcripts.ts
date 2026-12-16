/** Adds the transcript of a conversation with an AI tool as a copy of its file, and tells the tool and model when the file states them. */
// CONTRACT: documents/contracts/library-format.md#files-of-each-kind
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { isNonBlankString, isRecord } from "../../guards/index.js";
import { deriveSha256Hex } from "../../hash/index.js";
import { parseJsonObject } from "../../json/index.js";
import { stemOf } from "../../path/index.js";
import type { TranscriptSource } from "../details.js";
import { SourceError, createItem, limitsOf, runAdd, type AddSourceOptions, type AddSourceOutcome, type SourcesEnv } from "./env.js";

export interface AddTranscriptInput extends AddSourceOptions {
  /** The absolute path of a .md, .txt, .json or .jsonl file. */
  file: string;
  /** The file's name when absent. */
  title?: string | undefined;
}

const EXTENSIONS: ReadonlySet<string> = new Set([".md", ".txt", ".json", ".jsonl"]);

export type TranscriptOrigin = Pick<TranscriptSource, "tool" | "model">;

type Reading = { tool: string; model?: unknown };

/** What one line says about the tool that wrote the log; undefined for a line no known tool writes. */
function readLogLine(entry: Record<string, unknown>): Reading | undefined {
  const { type, payload, message } = entry;
  if (type === "session_meta" && isRecord(payload)) { return { tool: "Codex" }; }
  if (type === "turn_context" && isRecord(payload)) { return { tool: "Codex", model: payload["model"] }; }
  if ((type === "user" || type === "assistant") && isRecord(message) && isNonBlankString(entry["sessionId"])) { return { tool: "Claude Code", model: message["model"] }; }
  return undefined;
}

// Claude Code names the messages it writes itself "<synthetic>".
const isModelName = (value: unknown): value is string => isNonBlankString(value) && !value.startsWith("<");

/** Reads the session logs of Claude Code and Codex. @returns the tool and the first model named; empty when the text is neither */
export function detectTranscriptOrigin(text: string): TranscriptOrigin {
  let tool: string | undefined;
  for (const line of text.split("\n")) {
    if (!line.startsWith("{")) { continue; }
    const entry = parseJsonObject(line);
    const reading = entry && readLogLine(entry);
    if (!reading || (tool !== undefined && reading.tool !== tool)) { continue; }
    tool = reading.tool;
    if (isModelName(reading.model)) { return { tool, model: reading.model }; }
  }
  return tool === undefined ? {} : { tool };
}

export function addTranscript(env: SourcesEnv, input: AddTranscriptInput): Promise<AddSourceOutcome> {
  return runAdd(env, "transcript", async () => {
    const extension = path.extname(input.file).toLowerCase();
    if (!EXTENSIONS.has(extension)) { throw new SourceError("invalid", "A transcript is a .md, .txt, .json or .jsonl file"); }
    const { transcriptBytes } = limitsOf(env);
    if ((await fs.stat(input.file)).size > transcriptBytes) { throw new SourceError("too-large", `The transcript is over ${Math.round(transcriptBytes / (1024 * 1024))} MB`); }
    const bytes = new Uint8Array(await fs.readFile(input.file));
    const name = path.basename(input.file);
    const title = input.title?.trim() || stemOf(name);
    const origin = extension === ".jsonl" ? detectTranscriptOrigin(new TextDecoder().decode(bytes)) : {};
    const source: TranscriptSource = { kind: "transcript", ...origin, sha256: await deriveSha256Hex(bytes) };
    const existingId = env.deps.findPaper({ kind: "transcript", source, title });
    if (existingId) { return { status: "duplicate", existingId }; }
    const record = await createItem(env, input, {
      kind: "transcript", source, sourceName: name, fields: { title },
      // A fixed name: the user's could be one the library gives a meaning, like glossary.json.
      attachments: [{ name: `transcript${extension}`, bytes }],
    });
    return { status: "added", record, notices: [] };
  });
}
