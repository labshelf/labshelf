// Exports the runtime-neutral MCP server: JSON-RPC message handling and the tool contract.
export { createMcpServer } from "./mcpServer.js";
export type { McpServer, McpServerOptions, McpTool, McpToolResult } from "./mcpServer.js";
export { ToolRefusal, createTool, optionalCount, optionalFlag, optionalString, requiredString } from "./toolCall.js";
export type { ToolArgs, ToolDefinition } from "./toolCall.js";
