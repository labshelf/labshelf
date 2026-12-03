import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { applyLibraryChoice, createPendingImport, pickLibraryRoot } from '../../../src/library/node/sharedLibraryConfig';

const mockDetectSyncFolders = jest.fn();
const mockDetectLibraryFolder = jest.fn();
jest.mock('@labshelf/core/node', () => ({
  ...jest.requireActual('@labshelf/core/node'),
  detectSyncFolders: (...args: unknown[]) => mockDetectSyncFolders(...args),
  detectLibraryFolder: (...args: unknown[]) => mockDetectLibraryFolder(...args),
}));

const MIGRATE_LABEL = 'Coming from Zotero, Mendeley or Paperpile?';
const executeCommand = vscode.commands.executeCommand as jest.Mock;
const importCalls = () => executeCommand.mock.calls.filter(([name]) => name === 'labshelf.importLibrary').length;
const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('the first-run migrate choice', () => {
  let picked: string;
  let logError: jest.Mock;
  const deps = (startImport?: () => Promise<void>) => {
    logError = jest.fn(async () => {});
    return {
      sharedLibraryConfig: { readRoot: async () => null, recordRoot: jest.fn(async () => {}), path: () => '/config' },
      createLogger: () => ({ log: jest.fn(async () => {}), error: logError }),
      ...(startImport ? { startImport } : {}),
    } as never;
  };
  const pickMigrate = () => {
    (vscode.window.showQuickPick as jest.Mock).mockImplementationOnce(async (items: { label: string }[]) => items.find((item) => item.label === MIGRATE_LABEL));
    (vscode.window.showOpenDialog as jest.Mock).mockResolvedValueOnce([vscode.Uri.file(picked)]);
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockDetectSyncFolders.mockResolvedValue([]);
    mockDetectLibraryFolder.mockResolvedValue({ isLibrary: false, paperCount: 0 });
    picked = fs.mkdtempSync(path.join(os.tmpdir(), 'labshelf-first-run-'));
  });
  afterEach(() => {
    fs.rmSync(picked, { recursive: true, force: true });
  });

  it('4.4d runs labshelf.importLibrary only once the commands are registered', async () => {
    const pending = createPendingImport();
    pickMigrate();

    const root = await pickLibraryRoot(deps(pending.start));
    await flush();

    expect(root?.fsPath).toBe(vscode.Uri.file(picked).fsPath);
    expect(importCalls()).toBe(0);

    pending.commandsRegistered(jest.fn());
    expect(importCalls()).toBe(1);
    // A second registration signal does not run the import twice.
    pending.commandsRegistered(jest.fn());
    expect(importCalls()).toBe(1);
  });

  it('4.4d runs the import right away for a choice made after the commands are registered', async () => {
    const pending = createPendingImport();
    pending.commandsRegistered(jest.fn());
    expect(importCalls()).toBe(0);

    (vscode.window.showOpenDialog as jest.Mock).mockResolvedValueOnce([vscode.Uri.file(picked)]);
    await applyLibraryChoice('migrate', deps(pending.start));

    expect(importCalls()).toBe(1);
  });

  it('4.4d a failing deferred import is reported, not thrown', async () => {
    const pending = createPendingImport(async () => { throw new Error('no such command'); });
    pickMigrate();
    await pickLibraryRoot(deps(pending.start));
    const onError = jest.fn();

    expect(() => pending.commandsRegistered(onError)).not.toThrow();
    await flush();

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'no such command' }));
  });

  it('4.4d a failing import command does not reject the choice, which still returns the root, and is logged', async () => {
    executeCommand.mockImplementation(async (name: string) => { if (name === 'labshelf.importLibrary') { throw new Error('command not found'); } });
    pickMigrate();

    const root = await pickLibraryRoot(deps());
    await flush();

    expect(root?.fsPath).toBe(vscode.Uri.file(picked).fsPath);
    expect(logError).toHaveBeenCalledWith('firstRun', expect.objectContaining({ message: 'command not found' }), { action: 'import library' });
    executeCommand.mockReset();
  });
});
