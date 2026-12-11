// Mocks the numeric and string enums of the vscode API.
const FileType = {
  Unknown: 0,
  File: 1,
  Directory: 2,
  SymbolicLink: 64,
};

const ColorThemeKind = {
  Light: 1,
  Dark: 2,
  HighContrast: 3,
  HighContrastLight: 4,
};

const ProgressLocation = {
  Notification: 15,
  Window: 10,
  SourceControl: 1,
};

const TreeItemCollapsibleState = {
  None: 0,
  Collapsed: 1,
  Expanded: 2,
};

const TreeItemCheckboxState = {
  Unchecked: 0,
  Checked: 1,
};

const CodeActionKind = { QuickFix: 'quickfix' };
const CompletionItemKind = { Function: 2, Field: 4, Variable: 5, Class: 6, Module: 8, Value: 11, Keyword: 13, Snippet: 14, File: 16, Reference: 17 };
const CompletionTriggerKind = { Invoke: 0, TriggerCharacter: 1 };
const SymbolKind = { Module: 1, Namespace: 2, Class: 4, Property: 6, Field: 7, Struct: 22, Constant: 13 };
const DiagnosticSeverity = { Error: 0, Warning: 1, Information: 2, Hint: 3 };
const QuickPickItemKind = { Separator: -1, Default: 0 };
const StatusBarAlignment = { Left: 1, Right: 2 };
const ConfigurationTarget = { Global: 1, Workspace: 2, WorkspaceFolder: 3 };
const ViewColumn = { One: 1, Two: 2, Active: -1, Beside: -2 };
const TextDocumentChangeReason = { Undo: 1, Redo: 2 };

const TextEditorRevealType = { Default: 0, InCenter: 1, InCenterIfOutsideViewport: 2, AtTop: 3 };

module.exports = {
  FileType,
  ColorThemeKind,
  ProgressLocation,
  TreeItemCollapsibleState,
  TreeItemCheckboxState,
  CodeActionKind,
  CompletionItemKind,
  CompletionTriggerKind,
  SymbolKind,
  DiagnosticSeverity,
  QuickPickItemKind,
  StatusBarAlignment,
  ConfigurationTarget,
  ViewColumn,
  TextDocumentChangeReason,
  TextEditorRevealType,
};
