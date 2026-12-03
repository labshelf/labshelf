/** The sharing webviews are served once serving starts, a dialog request reaches the Library sidebar only after it said hello, and an editor opens its own. */
import * as vscode from 'vscode';
import { ShareWebviews } from '../../src/share/webviews';

function fakeWebview() {
  const listeners = new Set<(raw: unknown) => void>();
  const webview = {
    postMessage: jest.fn(async () => true),
    onDidReceiveMessage: (listener: (raw: unknown) => void) => { listeners.add(listener); return new vscode.Disposable(() => listeners.delete(listener)); },
  };
  const send = (raw: unknown) => listeners.forEach((listener) => listener(raw));
  return { webview: webview as unknown as vscode.Webview, post: webview.postMessage, send };
}

const hello = { channel: 'sharing', type: 'hello' };

describe('ShareWebviews', () => {
  it('queues an open request until the dialog webview says hello, and the latest request wins', async () => {
    const webviews = new ShareWebviews();
    const sidebar = fakeWebview();
    webviews.attach(sidebar.webview, { opensDialogs: true });
    await webviews.open({ kind: 'manageLinks' });
    await webviews.open({ kind: 'importLink', link: 'x' });
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith('labshelf.library.focus');
    expect(sidebar.post).not.toHaveBeenCalled();
    sidebar.send(hello);
    expect(sidebar.post).toHaveBeenCalledTimes(1);
    expect(sidebar.post).toHaveBeenCalledWith({ channel: 'sharing', type: 'open', request: { kind: 'importLink', link: 'x' } });
  });

  it('opens a dialog in the editor that asked once it is served, and in the sidebar before serving starts', async () => {
    const webviews = new ShareWebviews();
    const sidebar = fakeWebview();
    const editor = fakeWebview();
    webviews.attach(sidebar.webview, { opensDialogs: true });
    webviews.attach(editor.webview);
    sidebar.send(hello);
    const request = { kind: 'shareProject' as const, projectId: '/p' };
    await webviews.openIn(editor.webview, request);
    expect(editor.post).not.toHaveBeenCalled();
    expect(sidebar.post).toHaveBeenCalledWith({ channel: 'sharing', type: 'open', request });
    webviews.serve(() => new vscode.Disposable(() => undefined));
    await webviews.openIn(editor.webview, request);
    expect(editor.post).toHaveBeenCalledWith({ channel: 'sharing', type: 'open', request });
    expect(sidebar.post).toHaveBeenCalledTimes(1);
  });

  it('posts at once to a ready webview, and waits again after it is disposed', async () => {
    const webviews = new ShareWebviews();
    const first = fakeWebview();
    const attached = webviews.attach(first.webview, { opensDialogs: true });
    first.send(hello);
    await webviews.open({ kind: 'manageLinks' });
    expect(first.post).toHaveBeenCalledTimes(1);
    attached.dispose();
    await webviews.open({ kind: 'joinProject' });
    expect(first.post).toHaveBeenCalledTimes(1);
    const second = fakeWebview();
    webviews.attach(second.webview, { opensDialogs: true });
    second.send(hello);
    expect(second.post).toHaveBeenCalledWith({ channel: 'sharing', type: 'open', request: { kind: 'joinProject' } });
  });

  it('serves nothing until serving starts, then every attached webview now and later', () => {
    const webviews = new ShareWebviews();
    const early = fakeWebview();
    const stopEarly = webviews.attach(early.webview);
    const stops = new Map<vscode.Webview, jest.Mock>();
    const serveOn = jest.fn((webview: vscode.Webview) => { const stop = jest.fn(); stops.set(webview, stop); return new vscode.Disposable(stop); });
    expect(serveOn).not.toHaveBeenCalled();
    webviews.serve(serveOn);
    expect(serveOn).toHaveBeenCalledWith(early.webview);
    const late = fakeWebview();
    webviews.attach(late.webview);
    expect(serveOn).toHaveBeenCalledWith(late.webview);
    stopEarly.dispose();
    expect(stops.get(early.webview)).toHaveBeenCalled();
    expect(stops.get(late.webview)).not.toHaveBeenCalled();
  });
});
