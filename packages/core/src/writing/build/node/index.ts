// Exports the Node side of building a project: toolchain preparation, the install-and-rebuild loop, the build, and the per-project queue.
export { buildProject, ensureToolchain, offerTexInstall, readRootPageMap } from "./buildProject.js";
export type { ProjectBuildDeps, ProjectBuildOptions, ToolchainDeps } from "./buildProject.js";
export { ProjectBuildQueue } from "./projectBuildQueue.js";
