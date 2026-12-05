// Tests the VS Code paper glossary host: generation into the paper folder, the AI gate of refine, the summary search and the per-services registry.
import { DEFAULT_AI_SETTINGS, type AiSettings } from '@labshelf/core';
import { createPaperGlossaryHost, paperGlossaryHostOf, registerPaperGlossaryHost } from '../../src/glossary/paperGlossaryHost';

const vscode = require('vscode');

const PAGE_TEXT = 'We train with stochastic gradient descent (SGD). The learning rate is defined as the step size of each update.';

function fakeOpener() {
  return {
    open: jest.fn(async () => ({
      numPages: 1,
      getMetadata: async () => undefined,
      getPage: async () => ({ getTextContent: async () => ({ items: [{ str: PAGE_TEXT, transform: [1, 0, 0, 1, 0, 700] }] }) }),
      destroy: () => {},
    })),
  };
}

function memoryFs(files: Map<string, string | Uint8Array>) {
  return {
    exists: jest.fn(async (path: string) => files.has(path)),
    readText: jest.fn(async (path: string) => String(files.get(path))),
    writeText: jest.fn(async (path: string, text: string) => { files.set(path, text); }),
    readFile: jest.fn(async (path: string) => files.get(path) as Uint8Array),
  };
}

const records: Record<string, any> = {
  a: { id: 'a', title: 'A', path: '/lib/papers/a', citeKey: 'a', status: 'reading' },
  b: { id: 'b', title: 'B', path: '/lib/papers/b', citeKey: 'b', status: 'reading', url: 'https://arxiv.org/abs/2401.00001' },
  c: { id: 'c', title: 'C', path: '/lib/papers/c', citeKey: 'c', status: 'reading' },
};

function setup(options: { settings?: AiSettings; keys?: Record<string, string>; search?: any; sourceFacts?: any } = {}) {
  const files = new Map<string, string | Uint8Array>([
    ['/lib/papers/a/paper.pdf', new Uint8Array([1, 2, 3])],
    ['/lib/papers/b/paper.pdf', new Uint8Array([4, 5, 6])],
  ]);
  const fs = memoryFs(files);
  const logger = { log: jest.fn(async () => {}), error: jest.fn(async () => {}) } as any;
  const keys = options.keys ?? {};
  const host = createPaperGlossaryHost({
    services: { library: { paper: (id: string) => (records[id] ? { record: records[id] } : undefined) } as any, logger },
    fs, join: (a, b) => `${a}/${b}`, pdfOpener: fakeOpener() as any,
    ai: { settings: async () => options.settings ?? DEFAULT_AI_SETTINGS, credentials: { get: async (id: string) => keys[id], set: async () => {}, delete: async () => {} } as any, fetch: jest.fn() as any },
    ...(options.sourceFacts ? { sourceFacts: options.sourceFacts } : {}),
    search: () => options.search ?? null,
  });
  return { host, files, fs, logger };
}

const keyedSettings = (mode: 'off' | 'demand'): AiSettings => ({
  ...DEFAULT_AI_SETTINGS, connections: [{ id: 'anthropic', provider: 'anthropic', name: 'Anthropic' }], glossary: { mode },
});

describe('createPaperGlossaryHost', () => {
  it('generates a paper glossary into the paper folder, then leaves an unchanged paper alone', async () => {
    const { host, files } = setup();
    expect(await host.port.generate('a', false)).toBe('written');
    expect(files.has('/lib/papers/a/glossary.json')).toBe(true);
    const read = await host.port.read('a');
    expect(read.glossary.generated?.contentHash).toEqual(expect.any(String));
    expect(await host.port.generate('a', false)).toBe('unchanged');
  });

  it('skips a paper without a PDF and writes nothing', async () => {
    const { host, files } = setup();
    expect(await host.port.generate('c', false)).toBe('skipped');
    expect(files.has('/lib/papers/c/glossary.json')).toBe(false);
  });

  it('asks the source facts only for an arXiv paper', async () => {
    const sourceFacts = { factsOf: jest.fn(async () => ({ glossary: { macros: [], entries: [] } })) };
    const { host } = setup({ sourceFacts });
    await host.port.generate('a', false);
    expect(sourceFacts.factsOf).not.toHaveBeenCalled();
    await host.port.generate('b', false);
    expect(sourceFacts.factsOf).toHaveBeenCalledWith(records['b']);
  });

  it('generates every added paper one after another', async () => {
    const { host, files } = setup();
    await host.generateForAdded([{ id: 'a' }, { id: 'b' }]);
    expect(files.has('/lib/papers/a/glossary.json')).toBe(true);
    expect(files.has('/lib/papers/b/glossary.json')).toBe(true);
  });

  it('offers refine only with a keyed connection and the glossary mode not off', async () => {
    const none = setup();
    await none.host.port.read('a');
    expect(none.host.port.refine).toBeUndefined();
    const off = setup({ settings: keyedSettings('off'), keys: { anthropic: 'k' } });
    await off.host.port.read('a');
    expect(off.host.port.refine).toBeUndefined();
    const on = setup({ settings: keyedSettings('demand'), keys: { anthropic: 'k' } });
    await on.host.port.read('a');
    expect(on.host.port.refine).toEqual(expect.any(Function));
  });

  it('shows a VS Code error with the reason when refine fails', async () => {
    const { host } = setup({ settings: keyedSettings('demand'), keys: { anthropic: 'k' } });
    await host.port.read('c');
    const outcome = await host.port.refine!('c');
    expect(outcome.ok).toBe(false);
    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('no readable PDF'));
  });

  it('summarizes a term from the AI index matches, and finds nothing without an AI service', async () => {
    const search = { searchByText: jest.fn(async () => [{ id: 1, paperId: 'b', kind: 'chunk', page: 2, text: 'SGD is stochastic gradient descent.', score: 0.9 }]) };
    const withIndex = setup({ search });
    expect(await withIndex.host.port.summarize!('SGD')).toEqual({ definition: 'SGD is stochastic gradient descent.', by: 'extract' });
    const without = setup();
    expect(await without.host.port.summarize!('SGD')).toEqual({ definition: '', by: 'extract' });
  });
});

describe('paper glossary host registry', () => {
  it('finds the host registered for the same services object only', () => {
    const { host } = setup();
    const services = {};
    registerPaperGlossaryHost(services, host);
    expect(paperGlossaryHostOf(services)).toBe(host);
    expect(paperGlossaryHostOf({})).toBeUndefined();
  });
});
