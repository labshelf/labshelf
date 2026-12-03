import * as vscode from 'vscode';

import { createLibraryEvents } from '../../src/library/index.js';
import type { ActiveServices } from '../../src/command/index.js';

const buildServices = jest.fn();
const resolveRecordedRoot = jest.fn();
jest.mock('../../src/library/index.js', () => ({
  ...jest.requireActual('../../src/library/index.js'),
  resolveLibraryRoot: (...args: unknown[]) => resolveRecordedRoot(...args),
}));

import type { HostAdapters } from '../../src/activation/index.js';
import { LibraryRootController } from '../../src/activation/libraryRootController.js';
import { ExternalChangeHandling } from '../../src/activation/externalChangeHandling.js';

function fakeServices(): ActiveServices {
  return { logger: { log: jest.fn(), error: jest.fn() } } as unknown as ActiveServices;
}

function fakeContext(): vscode.ExtensionContext {
  return { subscriptions: [] } as unknown as vscode.ExtensionContext;
}

describe('LibraryRootController', () => {
  beforeEach(() => {
    buildServices.mockReset();
    browseRoot.mockReset();
    resolveRecordedRoot.mockReset();
  });

  // The watcher is stubbed: this suite is about one rebuild path, not its wiring.
  const sharedLibraryConfig = { readRoot: jest.fn(), recordRoot: jest.fn(), path: jest.fn() };
  const adapters = { paths: {}, sharedLibraryConfig } as unknown as HostAdapters;

  const browseRoot = jest.fn();

  function makeController(): LibraryRootController {
    const context = fakeContext();
    const events = createLibraryEvents();
    const externalChangeHandling = { watch: jest.fn() } as unknown as ExternalChangeHandling;
    return new LibraryRootController(context, events, externalChangeHandling, adapters, browseRoot, buildServices);
  }

  it('require() builds services once over the recorded root and caches the result', async () => {
    const services = fakeServices();
    buildServices.mockResolvedValue(services);
    resolveRecordedRoot.mockResolvedValue(vscode.Uri.file('/library'));
    const controller = makeController();

    const first = await controller.require();
    const second = await controller.require();

    expect(first).toBe(services);
    expect(second).toBe(services);
    expect(buildServices).toHaveBeenCalledTimes(1);
    expect(browseRoot).not.toHaveBeenCalled();
  });

  it('require() with no recorded root reveals the Library sidebar and asks nothing', async () => {
    resolveRecordedRoot.mockResolvedValue(undefined);
    const execute = jest.spyOn(vscode.commands, 'executeCommand').mockResolvedValue(undefined);

    expect(await makeController().require()).toBeNull();

    expect(execute).toHaveBeenCalledWith('labshelf.library.focus');
    expect(browseRoot).not.toHaveBeenCalled();
    expect(buildServices).not.toHaveBeenCalled();
    execute.mockRestore();
  });

  it('reconfigure() always rebuilds, even when services are already cached', async () => {
    const first = fakeServices();
    const second = fakeServices();
    buildServices.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    browseRoot.mockResolvedValue(vscode.Uri.file('/other'));
    resolveRecordedRoot.mockResolvedValue(vscode.Uri.file('/library'));
    const controller = makeController();

    await controller.require();
    const result = await controller.reconfigure();

    expect(result).toBe(second);
    expect(buildServices).toHaveBeenCalledTimes(2);
  });

  it('reconfigure() applies the root the folder picker returns', async () => {
    const services = fakeServices();
    buildServices.mockResolvedValue(services);
    browseRoot.mockResolvedValue(vscode.Uri.file('/picked'));

    expect(await makeController().reconfigure()).toBe(services);
    expect(buildServices).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ fsPath: '/picked' }), expect.anything(), adapters);
  });

  it('builds services over the host adapters', async () => {
    buildServices.mockResolvedValue(fakeServices());
    const root = vscode.Uri.file('/library');

    await makeController().applyRoot(root);

    expect(buildServices).toHaveBeenCalledWith(expect.anything(), root, expect.anything(), adapters);
  });

  it('reconfigure() leaves the open library alone and returns null when the folder picker is cancelled', async () => {
    buildServices.mockResolvedValue(fakeServices());
    browseRoot.mockResolvedValue(undefined);
    const controller = makeController();
    await controller.applyRoot(vscode.Uri.file('/library'));

    expect(await controller.reconfigure()).toBeNull();
    expect(controller.currentRoot()?.fsPath).toBe('/library');
    expect(buildServices).toHaveBeenCalledTimes(1);
  });

  it('never starts the AI service itself', async () => {
    const services = fakeServices();
    buildServices.mockResolvedValue(services);
    const controller = makeController();

    await controller.applyRoot(vscode.Uri.file('/library'));

    // The controller's own surface has no AI-related method; starting it is the caller's job.
    expect((controller as unknown as Record<string, unknown>).startAiService).toBeUndefined();
    expect((controller as unknown as Record<string, unknown>).maybeStartAi).toBeUndefined();
  });
});
