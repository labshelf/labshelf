/** Exports the Node side of the computed-notes domain: the managed Python and LabShelf's R with their providers, the cell runner and the tool locator. */
export { managedPythonPaths, createManagedPythonProvider, createSharedPythonProvider } from "./managedPython.js";
export type { PythonStatus, PythonProvider, ManagedPythonOptions, SharedPythonOptions } from "./managedPython.js";
export { createNodeCellRunner, bundledCellDrivers, noteWorkingDir, type NodeCellRunnerOptions } from "./nodeCellRunner.js";
export { locateTool, locateSystemTool, locatePreferredTool, isToolChoiceUnmet } from "./locateTool.js";
export type { LocatedTool, ToolChoiceUnmet } from "./locateTool.js";
export { createManagedRProvider, managedRFolder, managedRPaths, managedRscript, launchRscript, R_PIN_FILE } from "./managedR.js";
export type { ManagedRProvider, ManagedROptions, ManagedRPaths, ManagedRStatus, RRun } from "./managedR.js";
