import * as os from 'node:os';
import * as vscode from 'vscode';
import { applyLibraryChoice, listFirstRunChoices, listSidebarLibraryChoices } from '../../../src/library/node/sharedLibraryConfig';

const mockDetectSyncFolders = jest.fn();
const mockDetectLibraryFolder = jest.fn();
jest.mock('@labshelf/core/node', () => ({
  ...jest.requireActual('@labshelf/core/node'),
  detectSyncFolders: (...args: unknown[]) => mockDetectSyncFolders(...args),
  detectLibraryFolder: (...args: unknown[]) => mockDetectLibraryFolder(...args),
}));

describe('listFirstRunChoices', () => {
  it('lists a LabShelf folder per sync folder, then the local one, then the two escape hatches', () => {
    const choices = listFirstRunChoices(
      [{ tool: 'dropbox', path: '/home/me/Dropbox' }, { tool: 'syncthing', path: '/home/me/Sync' }],
      '/home/me',
    );

    expect(choices).toEqual([
      { kind: 'folder', path: '/home/me/Dropbox/LabShelf', label: '~/Dropbox/LabShelf', detail: 'synced by Dropbox' },
      { kind: 'folder', path: '/home/me/Sync/LabShelf', label: '~/Sync/LabShelf', detail: 'synced by Syncthing' },
      { kind: 'folder', path: '/home/me/LabShelf', label: '~/LabShelf', detail: 'only on this computer' },
      { kind: 'browse', label: 'Choose a folder…' },
      { kind: 'guide', label: 'How to sync between computers…' },
    ]);
  });

  it('offers the local folder, a browse and the guide when nothing is detected', () => {
    expect(listFirstRunChoices([], '/home/me').map((choice) => choice.kind)).toEqual(['folder', 'browse', 'guide']);
  });

  it('shows the full path for a sync folder outside the home folder', () => {
    const [choice] = listFirstRunChoices([{ tool: 'onedrive', path: '/mnt/OneDrive' }], '/home/me');
    expect(choice?.label).toBe('/mnt/OneDrive/LabShelf');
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

  it('lists the choices with ids a click can send back', async () => {
    mockDetectSyncFolders.mockResolvedValue([{ tool: 'dropbox', path: `${home}/Dropbox` }]);
    const choices = await listSidebarLibraryChoices();
    expect(choices).toEqual([
      { id: 'folder:0', label: '~/Dropbox/LabShelf', detail: 'synced by Dropbox' },
      { id: 'folder:1', label: '~/LabShelf', detail: 'only on this computer' },
      { id: 'browse', label: 'Choose a folder…' },
      { id: 'guide', label: 'How to sync between computers…' },
    ]);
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
});
