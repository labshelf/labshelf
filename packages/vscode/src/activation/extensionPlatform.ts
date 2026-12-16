// Declares what the desktop and the web composition roots hand the shared activation: adapters and the flows that differ.
import type * as vscode from "vscode";

import type { CellLanguage, DictionaryStore, EquationPort, ILogger, LibraryUiHost, PaperObjectsPort, PdfTextSource, RunCellPort, SidebarLibraryChoice, VariablesResult } from "@labshelf/core";

import type { EquationPortDeps } from "../equations/equationPort.js";
import type { ActiveServices } from "../command/index.js";
import type { SourcesPort } from "../libraryUi/index.js";
import type { VsCodePaperObjectsDeps } from "../library/index.js";
import type { SpacesService } from "../spaces/index.js";
import type { WritingProjects } from "../writing/index.js";
import type { OutputSourceHost } from "../writing/outputs/index.js";
import type { RegisterPlatformWriting } from "../writing/index.js";
import type { LibraryRootController } from "./libraryRootController.js";
import type { HostAdapters } from "./hostAdapters.js";

/** The ports the note hosts run cells, restart a note's process and install Python through. */
export interface CellHosts {
  runCell: RunCellPort;
  /** Stops the process of `language` that runs the cells of `noteKey`. */
  restartCell: NonNullable<LibraryUiHost["restartCell"]>;
  /** The variables the process of `language` holds for `noteKey`; {state:"none"} when it has none. */
  variables?(noteKey: string, language: CellLanguage): Promise<VariablesResult>;
  installPython: () => void;
}

export interface ExtensionPlatform {
  adapters: HostAdapters;
  registerWriting: RegisterPlatformWriting;
  /** Opens the native folder dialog (confirming an existing library) and records the folder; undefined when the user cancelled. */
  browseLibraryRoot(): Promise<vscode.Uri | undefined>;
  /** What the Library sidebar offers while no library is set: the folder choices, and applying one clicked there (the chosen root, or undefined). */
  libraryChoices?: { list(): Promise<SidebarLibraryChoice[]>; choose(id: string): Promise<vscode.Uri | undefined> };
  /** Runs once a saved library opened; the desktop offers to move it into a sync folder. */
  afterSavedLibraryOpened?(controller: LibraryRootController): Promise<void>;
  /** Registers the commands only this platform has; the manifest hides them elsewhere. */
  registerPlatformCommands?(context: vscode.ExtensionContext, controller: LibraryRootController, projects: WritingProjects, spaces: SpacesService): void;
  /** Builds the cell runner and the Python installer once per activation; absent where cells cannot run locally (the web). */
  createCellHosts?(context: vscode.ExtensionContext, logger: ILogger): CellHosts;
  /** Builds the port that adds, checks and reads sources of other kinds than papers over the open library; absent without Git and a disk (the web). */
  createSources?(services: ActiveServices): SourcesPort;
  /** Builds the reader's equation port over the open library; absent where the extension cannot fetch arXiv sources locally (the web). */
  createEquationPort?(deps: EquationPortDeps): EquationPort;
  /** Builds the notes' "From paper…" port over the open library; absent where PDF regions cannot be rendered (the web). */
  createPaperObjects?(deps: Omit<VsCodePaperObjectsDeps<PdfTextSource>, "pdf" | "tableVision">): PaperObjectsPort;
  /** Builds the machine-local spelling dictionaries the LabShelf editor proofs with; absent where there is no local disk (the web). */
  createDictionaries?(context: vscode.ExtensionContext, logger: ILogger): DictionaryStore;
  /** Builds this machine's source folders of linked outputs (globalState, the folder dialog, the runs); absent where commands cannot run locally (the web). */
  createOutputSources?(context: vscode.ExtensionContext, logger: ILogger): OutputSourceHost;
}
