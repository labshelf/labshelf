// Declares everything the extension needs from its host runtime, so activation code never touches Node directly.
import type {
  ConflictCopy, ConflictResolution, ILogger, LibraryFileSystem, LibraryLayout, OpenAiStorage, PathOps, PdfOpener, PdfjsLoader,
  PdfTextLayerBuilder, PdfOcrEngine, ProjectContentPort, ProjectDeviceDirs, ProjectWriteTracking, SidecarPort, PaperNotesPort, ReaderThemesPort, EditorPrefsPort,
  TextMerge,
} from "@labshelf/core";
import type { PdfjsLocator } from "../reader/index.js";
import type { SharedLibraryConfig, UriOfPath } from "../library/index.js";
import type { ConvertProject, PandocSetup } from "../writing/index.js";

/** OCR (absent when the user turned it off) and the step that gives scans a text layer. */
interface PdfTextServices {
  ocr: PdfOcrEngine | undefined;
  textLayerBuilder: PdfTextLayerBuilder;
}

/** The per-device places of one library that the extension writes outside the library folder. */
type HostDeviceLayout = ProjectDeviceDirs & {
  readonly appLogPath: string;
  readonly aiDatabasePath: string;
  readonly openAlexCacheDir: string;
};

export interface HostAdapters {
  paths: PathOps;
  /** The disk the library and the writing projects live on. */
  fs: LibraryFileSystem;
  /** The URI the VS Code file system opens for a path. */
  uriOf: UriOfPath;
  /** A logger that writes the library's rotating app.log. */
  createLogger(appLogPath: string): ILogger;
  pdfOpener: PdfOpener;
  /** The extension host's one pdf.js. */
  pdfjs: PdfjsLoader;
  createPdfTextServices(logger: ILogger): PdfTextServices;
  createSidecarPort(layout: Pick<LibraryLayout<string>, "paperDataPath" | "tmpDir">, logger: ILogger): SidecarPort;
  /** `notesPath` resolves a paper to the notes.qmd in its paper folder through the library index. */
  createPaperNotesPort(location: { notesPath(paperId: string): string | undefined; tmpDir(): string }, logger: ILogger): PaperNotesPort;
  createReaderThemesPort(layout: Pick<LibraryLayout<string>, "readerThemesPath" | "tmpDir">): ReaderThemesPort;
  /** The port of the library's editor-prefs.json, shared with the browser. */
  createEditorPrefsPort(layout: Pick<LibraryLayout<string>, "editorPrefsPath" | "tmpDir">): EditorPrefsPort;
  openAiStorage: OpenAiStorage;
  /** The line merge of a dirty document with its file's disk change (node-diff3). */
  textMerge: TextMerge;
  deviceLayout(root: string): HostDeviceLayout;
  /** Project data over the library's writing projects; logger and dirs are the open library's, which change with it. */
  createProjectWriteTracking(root: () => string | undefined, logger: ILogger): ProjectWriteTracking;
  createProjectData(logger: ILogger, deviceDirs: ProjectDeviceDirs, fs: LibraryFileSystem): ProjectContentPort;
  /** Lists the unresolved conflict copies a sync tool left in the library, merging against this device's bases. */
  scanLibraryConflicts(root: string, logger: ILogger): Promise<ConflictCopy[]>;
  resolveConflictCopy(copy: ConflictCopy, resolution: ConflictResolution, logger: ILogger, root: string): Promise<void>;
  /** Absent where documents cannot be converted (no pandoc on the web). */
  convertDocument?: ConvertProject;
  /** Finds and installs the pandoc convertDocument runs, with the open library's logger; absent on the web. */
  pandoc?: (logger: ILogger) => PandocSetup;
  sharedLibraryConfig: SharedLibraryConfig;
  reader: {
    locatePdfjs: PdfjsLocator;
    isMac: boolean;
  };
}
