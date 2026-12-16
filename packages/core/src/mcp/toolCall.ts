// What every MCP tool shares: reading its arguments, refusing a bad call with a sentence that says what to do, and answering one JSON text.
import { formatError } from "../errors/index.js";
import type { ILogger } from "../ports/index.js";
import type { McpTool, McpToolResult } from "./mcpServer.js";

export type ToolArgs = Record<string, unknown>;

/** A refusal of a tool call; the tool returns it as an isError result and writes nothing. */
export class ToolRefusal extends Error {
  /** `details` are further keys of the answer, beside `error`. */
  constructor(message: string, readonly details: Readonly<Record<string, unknown>> = {}) {
    super(message);
  }
}

function textResult(value: unknown, isError: boolean): McpToolResult {
  const content: McpToolResult["content"] = [{ type: "text", text: JSON.stringify(value, null, 2) }];
  return isError ? { content, isError: true } : { content };
}

const refusalResult = (refusal: ToolRefusal): McpToolResult => textResult({ ok: false, error: refusal.message, ...refusal.details }, true);

export function optionalString(args: ToolArgs, key: string): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new ToolRefusal(`The argument ${key} must be a string.`);
  return value;
}

export function requiredString(args: ToolArgs, key: string): string {
  const value = optionalString(args, key);
  if (value === undefined) throw new ToolRefusal(`The argument ${key} is required.`);
  return value;
}

/** @returns the whole number, `fallback` when absent; one outside the range is refused */
export function optionalCount(args: ToolArgs, key: string, range: { min: number; max: number; fallback: number }): number {
  const value = args[key];
  if (value === undefined) return range.fallback;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < range.min || value > range.max) {
    throw new ToolRefusal(`The argument ${key} must be a whole number from ${range.min} to ${range.max}.`);
  }
  return value;
}

export function optionalFlag(args: ToolArgs, key: string): boolean {
  const value = args[key];
  if (value !== undefined && typeof value !== "boolean") throw new ToolRefusal(`The argument ${key} must be true or false.`);
  return value === true;
}

export interface ToolDefinition {
  name: string;
  description: string;
  properties: Record<string, unknown>;
  required: string[];
  run(args: ToolArgs): Promise<unknown> | unknown;
}

/** Builds a tool whose answer is one JSON text; a refusal or failure answers {ok: false, error} with isError. */
export function createTool(definition: ToolDefinition, log: { logger: ILogger; module: string }): McpTool {
  const { name, description, properties, required, run } = definition;
  return {
    name,
    description,
    inputSchema: { type: "object", properties, required, additionalProperties: false },
    async call(args) {
      try {
        return textResult(await run(args), false);
      } catch (error) {
        if (error instanceof ToolRefusal) return refusalResult(error);
        await log.logger.error(log.module, error, { tool: name });
        return refusalResult(new ToolRefusal(formatError(error)));
      }
    },
  };
}
