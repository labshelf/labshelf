// Exports VS Code's runtime-neutral side of linked outputs: the source host's shape, one project's files, sources and watcher, and the native editor's hover, lenses and commands.
export { openProjectOutputs, type OutputSourceHost } from "./projectOutputs.js";
export { registerOutputLinks } from "./outputCommands.js";
