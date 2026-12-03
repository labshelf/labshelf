import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { applyLibraryChoice, listFirstRunChoices, listSidebarLibraryChoices, pickLibraryRoot } from '../../../src/library/node/sharedLibraryConfig';

const mockDetectSyncFolders = jest.fn();
const mockDetectLibraryFolder = jest.fn();
jest.mock('@labshelf/core/node', () => ({
  ...jest.requireActual('@labshelf/core/node'),
  detectSyncFolders: (...args: unknown[]) => mockDetectSyncFolders(...args),
  detectLibraryFolder: (...args: unknown[]) => mockDetectLibraryFolder(...args),
}));

const MIGRATE_LABEL = 'Coming from Zotero, Mendeley or Paperpile?';
const MIGRATE_DETAIL = 'Choose where your LabShelf library goes, then bring your papers in.';

describe('listFirstRunChoices', () => {
  it('4.3a lists a LabShelf folder per sync folder, then the local one, then the escape hatches with the migrate choice before the guide', () => {
    const choices = listFirstRunChoices(
      [{ tool: 'dropbox', path: '/home/me/Dropbox' }, { tool: 'syncthing', path: '/home/me/Sync' }],
      '/home/me',
    );

    expect(choices).toEqual([
      { kind: 'folder', path: '/home/me/Dropbox/LabShelf', label: '~/Dropbox/LabShelf', detail: 'synced by Dropbox', group: 'synced', name: 'Dropbox' },
      { kind: 'folder', path: '/home/me/Sync/LabShelf', label: '~/Sync/LabShelf', detail: 'synced by Syncthing', group: 'synced', name: 'Syncthing' },
      { kind: 'folder', path: '/home/me/LabShelf', label: '~/LabShelf', detail: 'only on this computer', group: 'local', name: 'Home folder' },
      { kind: 'browse', label: 'Choose a folder…' },
      { kind: 'migrate', label: MIGRATE_LABEL, detail: MIGRATE_DETAIL },
      { kind: 'guide', label: 'How to sync between computers…' },
    ]);
  });

  it('4.3a offers the local folder, a browse, the migrate choice and the guide when nothing is detected', () => {
    expect(listFirstRunChoices([], '/home/me').map((choice) => choice.kind)).toEqual(['folder', 'browse', 'migrate', 'guide']);
  });

  it('4.3a shows the full path for a sync folder outside the home folder', () => {
    const [choice] = listFirstRunChoices([{ tool: 'onedrive', path: '/mnt/OneDrive' }], '/home/me');
    expect(choice?.label).toBe('/mnt/OneDrive/LabShelf');
  });
});

describe('pickLibraryRoot quick pick', () => {
  const home = os.homedir();
  type Item = { label: string; kind?: number; description?: string; detail?: string };
  const deps = {
    sharedLibraryConfig: { readRoot: async () => null, recordRoot: jest.fn(async () => {}), path: () => '/config' },
    createLogger: () => ({ log: jest.fn(async () => {}), error: jest.fn(async () => {}) }),
  } as never;

  // Resolves showQuickPick with undefined so the loop ends, and returns what it was shown.
  async function shown(): Promise<{ items: Item[]; options: Record<string, unknown> }> {
    const quickPick = vscode.window.showQuickPick as jest.Mock;
    quickPick.mockResolvedValueOnce(undefined);
    expect(await pickLibraryRoot(deps)).toBeUndefined();
    const [items, options] = quickPick.mock.calls[0] as [Item[], Record<string, unknown>];
    return { items, options };
  }
  const separators = (items: Item[]): (string | undefined)[] => items.filter((i) => i.kind === vscode.QuickPickItemKind.Separator).map((i) => i.label);

  beforeEach(() => {
    jest.clearAllMocks();
    mockDetectSyncFolders.mockResolvedValue([]);
    mockDetectLibraryFolder.mockResolvedValue({ isLibrary: false, paperCount: 0 });
  });

  it('shows synced folders, this computer and the other ways under their headings when sync folders exist', async () => {
    mockDetectSyncFolders.mockResolvedValue([{ tool: 'dropbox', path: `${home}/Dropbox` }]);
    const { items, options } = await shown();
    expect(items).toEqual([
      { label: 'Synced across your computers', kind: vscode.QuickPickItemKind.Separator },
      expect.objectContaining({ label: '$(cloud) Dropbox', description: '~/Dropbox/LabShelf' }),
      { label: 'This computer only', kind: vscode.QuickPickItemKind.Separator },
      expect.objectContaining({ label: '$(home) Home folder', description: '~/LabShelf' }),
      { label: '', kind: vscode.QuickPickItemKind.Separator },
      expect.objectContaining({ label: '$(folder-opened) Choose another folder…' }),
      expect.objectContaining({ label: MIGRATE_LABEL, detail: MIGRATE_DETAIL }),
      expect.objectContaining({ label: '$(question) How do I sync between computers?' }),
    ]);
    expect(options).toEqual({
      title: 'LabShelf: Choose where to keep your papers',
      placeHolder: 'Your PDFs and notes go in this folder. You can move it later.',
      matchOnDescription: true,
    });
  });

  it('leaves out the synced heading when there are no sync folders', async () => {
    const { items, options } = await shown();
    expect(separators(items)).toEqual(['This computer only', '']);
    expect(items.map((i) => i.label)).not.toContain('Synced across your computers');
    expect(items.filter((i) => i.label.startsWith('$(cloud)'))).toEqual([]);
    expect(items[1]).toEqual(expect.objectContaining({ label: '$(home) Home folder', description: '~/LabShelf' }));
    expect(options['matchOnDescription']).toBe(true);
  });
});

describe('applyLibraryChoice and listSidebarLibraryChoices', () => {
  const home = os.homedir();
  const deps = () => {
    const recordRoot = jest.fn(async () => {});
    return { recordRoot, deps: {
      sharedLibraryConfig: { readRoot: async () => null, recordRoot, path: () => '/config' },
      createLogger: () => ({ log: jest.fn(async () => {}), error: jest.fn(async () => {}) }),
    } as never };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockDetectSyncFolders.mockResolvedValue([]);
    mockDetectLibraryFolder.mockResolvedValue({ isLibrary: false, paperCount: 0 });
  });

  it('4.3a lists the choices with ids a click can send back', async () => {
    mockDetectSyncFolders.mockResolvedValue([{ tool: 'dropbox', path: `${home}/Dropbox` }]);
    const choices = await listSidebarLibraryChoices();
    expect(choices).toEqual([
      { id: 'folder:0', label: 'Dropbox', detail: '~/Dropbox/LabShelf', role: 'place' },
      { id: 'folder:1', label: 'Keep it local', detail: '~/LabShelf', role: 'local' },
      { id: 'browse', label: 'Or choose a folder…', role: 'browse' },
      { id: 'migrate', label: MIGRATE_LABEL },
      { id: 'guide', label: 'How do I sync between computers?' },
      { id: 'browser', label: 'Also open it from any browser (Cloudflare)' },
    ]);
  });

  it('offers no place, only the home folder as a link, when no cloud folder is detected', async () => {
    const choices = await listSidebarLibraryChoices();
    expect(choices.map((c) => c.id)).toEqual(['folder:0', 'browse', 'migrate', 'guide', 'browser']);
    expect(choices[0]).toEqual({ id: 'folder:0', label: 'Keep it local', detail: '~/LabShelf', role: 'local' });
  });

  it('records a folder choice and returns its Uri', async () => {
    const { recordRoot, deps: d } = deps();
    const uri = await applyLibraryChoice('folder:0', d);
    expect(recordRoot).toHaveBeenCalledWith(`${home}/LabShelf`, expect.anything());
    expect(uri?.fsPath).toBe(`${home}/LabShelf`);
  });

  it('runs the sync guide for "guide" and records nothing', async () => {
    const { recordRoot, deps: d } = deps();
    expect(await applyLibraryChoice('guide', d)).toBeUndefined();
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith('labshelf.syncGuide');
    expect(recordRoot).not.toHaveBeenCalled();
  });

  it('opens the sync guide for the browser (Cloudflare) link and records nothing', async () => {
    const { recordRoot, deps: d } = deps();
    expect(await applyLibraryChoice('browser', d)).toBeUndefined();
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith('labshelf.syncGuide');
    expect(recordRoot).not.toHaveBeenCalled();
  });

  it('ignores an unknown id', async () => {
    const { recordRoot, deps: d } = deps();
    expect(await applyLibraryChoice('folder:9', d)).toBeUndefined();
    expect(await applyLibraryChoice('/etc', d)).toBeUndefined();
    expect(recordRoot).not.toHaveBeenCalled();
  });

  it('opens a found library only when the user confirms', async () => {
    mockDetectLibraryFolder.mockResolvedValue({ isLibrary: true, paperCount: 3 });
    const { recordRoot, deps: d } = deps();
    expect(await applyLibraryChoice('folder:0', d)).toBeUndefined();
    expect(recordRoot).not.toHaveBeenCalled();
    (vscode.window.showInformationMessage as jest.Mock).mockResolvedValueOnce('Open');
    expect(await applyLibraryChoice('folder:0', d)).toBeDefined();
    expect(recordRoot).toHaveBeenCalledTimes(1);
  });

  describe('the migrate choice', () => {
    let picked: string;
    beforeEach(() => {
      picked = fs.mkdtempSync(path.join(os.tmpdir(), 'labshelf-migrate-'));
    });
    afterEach(() => {
      fs.rmSync(picked, { recursive: true, force: true });
    });

    const pickFolder = () => (vscode.window.showOpenDialog as jest.Mock).mockResolvedValueOnce([vscode.Uri.file(picked)]);

    it('4.3a picks a folder, records it as the library and then runs labshelf.importLibrary', async () => {
      pickFolder();
      const { recordRoot, deps: d } = deps();

      await applyLibraryChoice('migrate', d);

      expect(vscode.window.showOpenDialog).toHaveBeenCalledTimes(1);
      expect(recordRoot).toHaveBeenCalledWith(picked, expect.anything());
      expect(vscode.commands.executeCommand).toHaveBeenCalledWith('labshelf.importLibrary');
      const recorded = recordRoot.mock.invocationCallOrder[0] as number;
      const imported = (vscode.commands.executeCommand as jest.Mock).mock.invocationCallOrder[0] as number;
      expect(recorded).toBeLessThan(imported);
    });

    it('4.3a does nothing when the folder pick is cancelled', async () => {
      (vscode.window.showOpenDialog as jest.Mock).mockResolvedValueOnce(undefined);
      const { recordRoot, deps: d } = deps();

      expect(await applyLibraryChoice('migrate', d)).toBeUndefined();

      expect(recordRoot).not.toHaveBeenCalled();
      expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith('labshelf.importLibrary');
    });

    it('4.3a does not run the import when the user declines to open an existing library in the picked folder', async () => {
      pickFolder();
      mockDetectLibraryFolder.mockResolvedValue({ isLibrary: true, paperCount: 3 });
      const { recordRoot, deps: d } = deps();

      expect(await applyLibraryChoice('migrate', d)).toBeUndefined();

      expect(recordRoot).not.toHaveBeenCalled();
      expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith('labshelf.importLibrary');
    });

    it('4.3a does not run the import when recording the folder fails', async () => {
      pickFolder();
      const { recordRoot, deps: d } = deps();
      recordRoot.mockRejectedValueOnce(new Error('disk full'));

      await applyLibraryChoice('migrate', d);

      expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith('labshelf.importLibrary');
    });

    it('4.3a runs the same steps from the first-run quick pick', async () => {
      pickFolder();
      const { recordRoot, deps: d } = deps();
      (vscode.window.showQuickPick as jest.Mock).mockImplementationOnce(async (items: { label: string }[]) =>
        items.find((item) => item.label === MIGRATE_LABEL));

      await pickLibraryRoot(d);

      expect(recordRoot).toHaveBeenCalledWith(picked, expect.anything());
      expect(vscode.commands.executeCommand).toHaveBeenCalledWith('labshelf.importLibrary');
    });
  });
});
