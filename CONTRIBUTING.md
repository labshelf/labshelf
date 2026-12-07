# Contributing to LabShelf

Thanks for helping. LabShelf is early and built by one person, so bug reports with clear steps are as valuable as code.

## Reporting a bug or asking for a feature

Open an issue in [labshelf/labshelf](https://github.com/labshelf/labshelf/issues/new/choose) and pick a template. For questions and ideas that are not yet a concrete request, use [Discussions](https://github.com/labshelf/labshelf/discussions) or the [LabShelf Discord](https://discord.gg/TE8nbeZdxf).

Security problems go by email, not in an issue. See [SECURITY.md](SECURITY.md).

## Repository layout

| Path | What it holds |
|---|---|
| `packages/core` | The shared library logic: the library folder, metadata, BibTeX, search. |
| `packages/vscode` | The VS Code extension. |
| `packages/browser` | The Chrome and Firefox extension. |
| `packages/terminal` | The `labshelf` terminal app and CLI. |
| `website` | [labshelf.org](https://labshelf.org). |
| `documents` | Product, UI and code guidance, and the contracts for files and protocols. |
| `scripts`, `tools` | Lint, build, release and development tooling. |

## Building and running

You need Node.js and [pnpm](https://pnpm.io).

```sh
pnpm install
pnpm build:vscode
```

To try the VS Code extension, open the repository in VS Code and run **Run Extension** from the Run and Debug view. It opens a development window on `test-workspace/`. For a rebuild on save, run `pnpm dev:vscode`.

The other apps build from their package: `pnpm --filter @labshelf/browser build`, `pnpm --filter @labshelf/terminal build`.

Run the tests of the package you changed, for example `pnpm --filter @labshelf/core test`, and `pnpm typecheck` and `pnpm lint` before opening a pull request.

## Before you change code

Read the guidance relevant to the change:

- [Product](documents/product.md): audience, purpose and product concepts.
- [UI and UX](documents/ui.md): interaction and presentation decisions.
- [Code](documents/code.md): architecture, boundaries and data handling.
- [Contracts](documents/contracts/): persistent formats and protocols; open only those affected by the change.

These describe product direction and engineering rules. Check the implementation for current capabilities; screens and ideas alone do not establish that a feature works.

For anything larger than a small fix, open an issue first so we can agree on the approach.

## Pull requests

- Keep one change per pull request, and describe what it changes for the user.
- Write code, comments, commit messages and documentation in English.
- Changes to a file format or protocol update the matching document in `documents/contracts/`.

By contributing you agree that your contribution is licensed under the [AGPL-3.0](LICENSE).
