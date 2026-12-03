// Exports the editor area's public API: the workspace, its shell and the tab registry.
export { createWorkspace, createPageShell, JOIN_PREFIX, extractJoinInvite, type Workspace, type PageShell } from "./workspace";
export { TAB_KINDS, setPaperTabNames, type ProjectServices, type TabContext } from "./tabKinds";
export { requestSettingsCategory } from "./settingsFocus";
