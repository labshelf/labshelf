# AI settings: what is left

The AI category of Settings is built (see [product.md](../product.md#ai-settings)): connections, Local only, Read equations and tables, Similar papers and keys per app. This note keeps what is not built.

## Embedding model downloaded by LabShelf

Similar papers can use word matching or an embedding model from a connection. A model that LabShelf itself downloads and runs on the machine is not built. A local server already works through a Custom connection. A download would add a method to the Similar papers card with its size, status and Test. A model change needs a full reindex, since vectors from different models cannot be compared.

## External agents

`labshelf mcp` (`packages/terminal/src/cli/mcpCommand.ts`) serves deck tools to an external agent. LabShelf makes no AI call there and holds no key, so it is not an AI function. A later "External agents" block could explain how to connect a client to it. See [External AI through MCP](../plans/ai-mcp/plan.md).

## Later functions

Each new AI feature adds a block of the same shape: its own methods (local first, when there is one), a connection and a model from the shared list, and its own test. Planned and not built: the reading and writing actions of [Embedded AI](../plans/ai-embedded/plan.md), whose provider setup is the Connections list, and read aloud and translation with local open models ([read-aloud-and-translation.md](read-aloud-and-translation.md)). The Embedded AI plan's D4 holds: show which model receives a request, keep credentials out of the synced library and never switch silently to a cloud model when a provider fails.

## Checked

The key records live in `ai-key-records.json` at the device state root; the browser reads and writes them through LabShelf Helper (`aiKeyRecordsRead` and `aiKeyRecordsWrite`, announced as the `aiKeyRecords` capability), so no bridge is needed.
