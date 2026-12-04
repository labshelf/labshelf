# AI settings

The AI category of the Settings tab becomes real and is organised by function: one place to add AI connections, then one block per feature that uses AI. Today AI only reads equations and tables from images, but more features will use it, and each one should pick its own connection and model from the shared list.

This is an idea, not a plan. Nothing here is decided at the level of files or contracts.

## Where things stand

- The only calls to an AI provider are in `packages/core/src/equations/aiVisionSource.ts`: Anthropic Messages API and OpenAI Chat Completions, with a PNG crop as input, to read an equation (LaTeX) or a table (Markdown). The provider order is fixed (Anthropic, then OpenAI; the first stored key wins), with a 30 s timeout and no retry.
- The reader tries the arXiv source first, then pix2tex, then AI. The order is in code; the user cannot change it.
- Keys: VS Code keeps them in SecretStorage (`labshelf.ai.anthropicKey`, `labshelf.ai.openaiKey`); the browser keeps them in plain text in `storage.local`; the terminal has no AI.
- In `packages/core/src/settingsTab/catalog.ts`, `ai.enabled`, the two key fields and the rebuild-index action are real. `ai.visionProvider`, the model fields, `ai.similarCount` and `ai.localOnly` are mocks.
- The AI category also holds **Similar papers**, which uses no model at all (see [Similar papers](#similar-papers)).
- Two plans already cover the wider AI direction: [Embedded AI](../plans/ai-embedded/plan.md) (own API keys or downloaded local models, switching between them, reading and writing actions in the app) and [External AI through MCP](../plans/ai-mcp/plan.md). The Connections list below is where Embedded AI's provider setup would live, so the two should be designed together. This note agrees with Embedded AI's D4: show which model receives a request, keep credentials out of the synced library, and never switch silently to a cloud model when a provider fails.

## Keys stay per app

Each app keeps its own keys, and a key added in one app is never copied to another. This keeps a key in the store the user put it in (VS Code's SecretStorage should not leak into a less protected store), and it keeps LabShelf from moving secrets around.

AI features need a desktop side: VS Code with the extension, or the browser with LabShelf Helper. Without the Helper, the browser does not offer AI features.

### Notice of a key in another app

When the user adds a key in one app, that app writes a record with no secret in it: provider, app and date, for example `anthropic · added in VS Code · 2026-12-04`. It never holds the key, part of it, or a hash of it.

When another app opens the AI category and finds a record for a provider it has no key for, it shows a notice:

> An Anthropic key was added in VS Code. For security, keys are not shared between apps. To use it here, add it again.

The notice has **Add key** and **Don't use here** (hides it). It works in both directions. The record lives somewhere both apps can read on the same machine and that does not sync to other devices; the library's device-local files are the first candidate, read by the browser through the Helper. Not yet checked: whether the Helper or the bridge can read that location.

## Connections

A central list of AI connections. Each connection has:

| Field | Notes |
|---|---|
| Provider | Anthropic, OpenAI, Gemini, or **Custom (OpenAI-compatible)** |
| Base URL | Custom only, e.g. `https://openrouter.ai/api/v1` or `http://localhost:11434/v1` |
| Key | Optional for local servers |

There is no single standard AI API: request shapes, auth headers and image input differ by provider, so a key alone is not enough to make a call. The presets cover the usual case (paste the key; the provider can be guessed from prefixes such as `sk-ant-`). Custom covers everything that speaks the OpenAI format: OpenRouter, Groq, Mistral, DeepSeek, Together, Gemini's compatible endpoint, and local models through Ollama or LM Studio.

**Test connection** checks only that the key and URL work (for example by listing models). It is fast and costs nothing.

### Local only

`ai.localOnly` becomes a global switch: when on, no AI request leaves the machine. Only connections to local servers stay usable, and features fall back to their local methods.

## Functions

Each AI feature is a block under the connections. It picks a connection and a model, and it has its own **Test**, which runs the real task on a sample input. That catches the case where the key works but the model cannot do the task, such as a model without image input.

### Read equations and tables from images

The first function. One block covers equations and tables. It lists the methods in a fixed order, from cheapest and most private to the one that costs money and sends the image out, and each method has an on/off switch:

| # | Method | Shown |
|---|---|---|
| 1 | Paper source (arXiv) | Used when the paper has an arXiv source |
| 2 | pix2tex, on this machine | Installed and working · Installed, failed its test · Not installed (Install, about 400 MB) · Not supported on this machine. Note: equations only |
| 3 | My AI | Connection and model pickers, and **Test** |

- The order is fixed and cannot be reordered; only the switches change.
- pix2tex reads only equations, so a table goes from the source straight to AI.
- "Working" for pix2tex needs a real run. The provider today reports only installed, missing or unsupported (`packages/core/src/equations/node/installPix2tex.ts`), so the block adds a test that runs pix2tex on a sample image. It runs when the user clicks, not each time the tab opens, because loading the model takes a few seconds.
- The AI test sends a sample equation and checks that the answer is plausible LaTeX.

### Similar papers

The Related tab lists papers similar to the open one. It runs entirely on the user's machine, but today it is not a model:

- `HashEmbeddingProvider` (`packages/core/src/ai/embedding.ts`, model id `labshelf/hash-bow-384`) hashes each word of a text into one of 384 buckets and normalises the counts. It is a bag-of-words vector, so it matches papers that share words, not papers that share meaning.
- The indexer (`packages/core/src/ai/ingestion.ts`, `chunk.ts`) extracts the PDF text, splits it by section and paragraph, and stores one vector per chunk in a SQLite database in the device-local files (`aiDatabasePath`, `packages/core/src/ai/node/sqliteStore.ts`). It reindexes a paper when it is added or changed.
- `findSimilarPapers` (`packages/core/src/ai/aiService.ts`) embeds the paper's title and summary, scans the 40 closest chunks of other papers and returns up to 8 papers.
- VS Code only: `startAiService` starts it when `labshelf.ai.enabled` is on (the default), and only VS Code wires `findSimilar`. The browser has no Related list.

The embedding provider is a port (`IEmbeddingProvider`), and the vector store is keyed by the provider's model id, so a real embedding model can replace the hash provider. A model change needs a full reindex, since vectors from different models cannot be compared.

As a block in the AI category:

| Method | Shown |
|---|---|
| Word matching, built in | Always available, nothing downloaded |
| Embedding model on this machine | A model LabShelf downloads, or a local server; size, status, Test |
| Embedding model from a connection | A connection and an embedding model from the shared list |

With a cloud connection, the text of every paper is sent to the provider while indexing. The block must say so before the first run, and `ai.localOnly` turns that method off. Also in the block: index on or off, the number of papers listed (`ai.similarCount`), Rebuild, and the index size and paper count.

### Other uses checked

A search of the code for other AI or model use found:

- **pix2tex** (local model for equations) is part of [Read equations and tables from images](#read-equations-and-tables-from-images). Its install and removal belong in the Tools category.
- **OCR** (Tesseract, VS Code only, `packages/vscode/src/reader/node/pdfjs.ts`) runs a local recognition model with its language data cached in `globalStorage/ocr-cache`. It needs no key or connection, so it stays in the reader and Tools settings, not in the AI category.
- **`labshelf mcp`** (`packages/terminal/src/cli/mcpCommand.ts`) serves deck tools to an external agent. LabShelf makes no AI call there and holds no key, so it is not an AI function in this sense. A later "External agents" block could explain how to connect a client to it.
- **Planned, not built**: the reading and writing actions of [Embedded AI](../plans/ai-embedded/plan.md), and read aloud and translation with local open models ([read-aloud-and-translation.md](read-aloud-and-translation.md)). Each would become a function block.

No other provider call, embedding API or local model was found.

### Later functions

Each new AI feature adds a block of the same shape: its own methods (local first, when there is one), a connection and a model from the shared list, and its own test.
