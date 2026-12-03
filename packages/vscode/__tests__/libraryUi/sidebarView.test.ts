// Tests Space sidebar refreshes across readiness, store changes and library switches.
import * as vscode from 'vscode';
import { LibrarySidebarView } from '../../src/libraryUi/index';
import { createLibraryEvents } from '../../src/library/index';

jest.mock('../../src/libraryUi/listPanel', () => ({
  ...jest.requireActual('../../src/libraryUi/listPanel'),
  readLibraryBundleDir: () => vscode.Uri.file('/bundle'), listPanelHtml: async () => '',
}));
jest.mock('../../src/share/webviews', () => ({ sharingWebviews: { attach: () => ({ dispose() {} }) } }));

describe('sidebarSpaces.test', () => {
  it('posts Space rows on ready, store changes, library changes and root changes', async () => {
    jest.useFakeTimers();
    let storeChanged: () => void = () => {};
    const rootChanged = new vscode.EventEmitter<void>();
    const events = createLibraryEvents();
    const list = jest.fn(() => [{ state: 'unreadable', id: 's', reason: 'Unreadable' }]);
    const spaces = {
      current: () => ({ store: { list, onChange: (fn: () => void) => { storeChanged = fn; return jest.fn(); } }, port: { library: () => new Map() } }),
      onDidChange: rootChanged.event,
    };
    const view = new LibrarySidebarView({
      extensionUri: vscode.Uri.file('/extension'), events, spaces, getSnapshot: () => undefined,
      projects: { rows: async () => [], onDidChange: new vscode.EventEmitter<void>().event },
      projectTrees: { snapshot: async () => null, onDidChange: new vscode.EventEmitter<void>().event },
    } as never);
    let receive: (raw: unknown) => void = () => {};
    const postMessage = jest.fn(async () => true);
    await view.resolveWebviewView({ webview: {
      onDidReceiveMessage: (fn: typeof receive) => { receive = fn; }, postMessage,
    }, onDidDispose: jest.fn() } as never);
    receive({ type: 'ready' });
    await Promise.resolve();
    expect(postMessage).toHaveBeenCalledWith({ type: 'spaces', rows: [{ id: 's', name: 's', unreadable: 'Unreadable' }] });
    for (const change of [() => storeChanged(), () => events.paperDeleted.fire({ id: 'p' }), () => rootChanged.fire()]) {
      postMessage.mockClear(); change();
      await jest.advanceTimersByTimeAsync(60);
      expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'spaces' }));
    }
    view.dispose();
    jest.useRealTimers();
  });
});

describe('sidebar without a library', () => {
  const choices = [{ id: 'folder:0', label: '~/LabShelf', detail: 'only on this computer' }, { id: 'browse', label: 'Choose a folder…' }];
  async function open(extra: Record<string, unknown>) {
    const view = new LibrarySidebarView({
      extensionUri: vscode.Uri.file('/extension'), events: createLibraryEvents(), getSnapshot: () => undefined,
      projects: { rows: async () => [], onDidChange: new vscode.EventEmitter<void>().event },
      projectTrees: { snapshot: async () => null, onDidChange: new vscode.EventEmitter<void>().event },
      ...extra,
    } as never);
    let receive: (raw: unknown) => void = () => {};
    const postMessage = jest.fn(async () => true);
    await view.resolveWebviewView({ webview: {
      onDidReceiveMessage: (fn: typeof receive) => { receive = fn; }, postMessage,
    }, onDidDispose: jest.fn() } as never);
    return { view, postMessage, send: async (m: unknown) => { receive(m); await new Promise((r) => setTimeout(r, 0)); } };
  }

  it('posts noLibrary with the choices after ready when no library is set', async () => {
    const libraryChoices = { list: jest.fn(async () => choices), choose: jest.fn(async () => {}) };
    const { view, postMessage, send } = await open({ libraryChoices });
    await send({ type: 'ready' });
    expect(postMessage).toHaveBeenCalledWith({ type: 'noLibrary', choices });
    view.dispose();
  });

  it('applies a chosen library even though no library paths exist', async () => {
    const libraryChoices = { list: jest.fn(async () => choices), choose: jest.fn(async () => {}) };
    const { view, send } = await open({ libraryChoices });
    await send({ type: 'ready' });
    await send({ type: 'chooseLibrary', id: 'folder:0' });
    expect(libraryChoices.choose).toHaveBeenCalledWith('folder:0');
    view.dispose();
  });

  it('does not post noLibrary when a papers root is set, and posts the library instead', async () => {
    const libraryChoices = { list: jest.fn(async () => choices), choose: jest.fn(async () => {}) };
    const { view, postMessage, send } = await open({
      libraryChoices, getSnapshot: () => ({ papers: new Map(), collections: new Map() }),
    });
    view.setLibrary(vscode.Uri.file('/lib/papers'));
    await send({ type: 'ready' });
    expect(postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'noLibrary' }));
    expect(libraryChoices.list).not.toHaveBeenCalled();
    view.dispose();
  });

  it('posts nothing about choices when the host offers none', async () => {
    const { view, postMessage, send } = await open({});
    await send({ type: 'ready' });
    expect(postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'noLibrary' }));
    view.dispose();
  });
});


describe('sidebar Export folder…', () => {
  it('runs labshelf.exportLibrary with the folder on disk and the highlights embedded', async () => {
    const view = new LibrarySidebarView({
      extensionUri: vscode.Uri.file('/extension'), events: createLibraryEvents(), getSnapshot: () => ({ papers: new Map(), collections: new Map() }),
      paths: { sep: '/', join: (...parts: string[]) => parts.join('/') },
      projects: { rows: async () => [], onDidChange: new vscode.EventEmitter<void>().event },
      projectTrees: { snapshot: async () => null, onDidChange: new vscode.EventEmitter<void>().event },
    } as never);
    let receive: (raw: unknown) => void = () => {};
    await view.resolveWebviewView({ webview: {
      onDidReceiveMessage: (fn: typeof receive) => { receive = fn; }, postMessage: jest.fn(async () => true),
    }, onDidDispose: jest.fn() } as never);
    view.setLibrary(vscode.Uri.file('/lib/papers'));
    (vscode.commands.executeCommand as jest.Mock).mockClear();

    receive({ type: 'exportFolder', path: 'papers/Thesis' });
    await new Promise((r) => setTimeout(r, 0));

    expect(vscode.commands.executeCommand).toHaveBeenCalledWith('labshelf.exportLibrary', { folder: '/lib/papers/Thesis', embedHighlights: true });
    view.dispose();
  });
});
