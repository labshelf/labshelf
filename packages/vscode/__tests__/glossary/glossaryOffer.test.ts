// Tests the AI glossary offer after a user add: one message per batch, the connection pick, Don't ask again, Automatic without asking, the first-use notice and the one error message.
import * as path from 'node:path';
import * as vscode from 'vscode';

import { DEFAULT_AI_SETTINGS, type AiConnection, type AiSettings, type ImportOutcome, type PaperRecord } from '@labshelf/core';
import { GLOSSARY_AI_NOTICE_KEY, offerGlossaryAi, registerGlossaryOffer } from '../../src/glossary/glossaryOffer';
import { registerPaperGlossaryHost } from '../../src/glossary/paperGlossaryHost';
import { importPapers } from '../../src/command/importProgress';

const C1: AiConnection = { id: 'c1', provider: 'anthropic', name: 'Anthropic' };
const C2: AiConnection = { id: 'c2', provider: 'openai', name: 'OpenAI' };

const window = vscode.window as unknown as Record<string, jest.Mock>;

function setup(glossary: AiSettings['glossary'], keys: Record<string, string> = { c1: 'k1', c2: 'k2' }, noticeShown = true) {
  let settings: AiSettings = { ...DEFAULT_AI_SETTINGS, connections: [C1, C2], glossary };
  const state = new Map<string, unknown>(noticeShown ? [[GLOSSARY_AI_NOTICE_KEY, true]] : []);
  const deps = {
    ai: {
      read: jest.fn(async () => settings),
      write: jest.fn(async (next: AiSettings) => { settings = next; }),
      credentials: { get: async (id: string) => keys[id], set: async () => {}, delete: async () => {} },
    },
    globalState: { get: (key: string) => state.get(key), update: jest.fn(async (key: string, value: unknown) => { state.set(key, value); }) } as any,
  };
  const order: string[] = [];
  let finishGeneration: () => void = () => {};
  const generated = new Promise<void>((resolve) => { finishGeneration = () => { order.push('generated'); resolve(); }; });
  const target = {
    generated,
    refine: jest.fn(async (paperId: string) => { order.push(`refine ${paperId}`); return { ok: true }; }),
    logger: { log: jest.fn(async () => {}), error: jest.fn(async () => {}) } as any,
  };
  return { deps, target, finishGeneration, order, settings: () => settings, state };
}

const papers = [{ id: 'a', title: 'Paper A' }, { id: 'b', title: 'Paper B' }, { id: 'c', title: 'Paper C' }];

beforeEach(() => {
  jest.clearAllMocks();
  window.showInformationMessage!.mockImplementation(async () => undefined);
  window.showQuickPick!.mockImplementation(async () => undefined);
});

describe('offerGlossaryAi', () => {
  it('asks once for a batch in On demand mode and refines nothing on Not now', async () => {
    const { deps, target, finishGeneration } = setup({ mode: 'demand' });
    finishGeneration();
    window.showInformationMessage!.mockResolvedValueOnce('Not now');
    await offerGlossaryAi(deps, papers, target);
    expect(window.showInformationMessage).toHaveBeenCalledTimes(1);
    expect(window.showInformationMessage).toHaveBeenCalledWith(expect.stringContaining('Generate the glossary of 3 papers with AI?'), 'Use AI', 'Not now', "Don't ask again");
    expect(target.refine).not.toHaveBeenCalled();
  });

  it("names the paper when one was added, and Don't ask again sets the mode off", async () => {
    const { deps, target, settings } = setup({ mode: 'demand' });
    window.showInformationMessage!.mockResolvedValueOnce("Don't ask again");
    await offerGlossaryAi(deps, [papers[0]!], target);
    expect(window.showInformationMessage).toHaveBeenCalledWith(expect.stringContaining("Generate the glossary of 'Paper A' with AI?"), 'Use AI', 'Not now', "Don't ask again");
    expect(settings().glossary.mode).toBe('off');
    expect(target.refine).not.toHaveBeenCalled();
  });

  it('with two keyed connections, Use AI picks one by name and refines every paper after generation', async () => {
    const { deps, target, finishGeneration, order, settings } = setup({ mode: 'demand' });
    window.showInformationMessage!.mockResolvedValueOnce('Use AI');
    window.showQuickPick!.mockImplementationOnce(async (items: { label: string }[]) => items[1]);
    const done = offerGlossaryAi(deps, papers, target);
    await new Promise((resolve) => setTimeout(resolve, 0));
    finishGeneration();
    await done;
    const items = window.showQuickPick!.mock.calls[0]![0] as { label: string }[];
    expect(items.map((item) => item.label)).toEqual(['Anthropic', 'OpenAI']);
    expect(settings().glossary.connectionId).toBe('c2');
    expect(order).toEqual(['generated', 'refine a', 'refine b', 'refine c']);
    expect(window.withProgress).toHaveBeenCalledWith(expect.objectContaining({ cancellable: true }), expect.any(Function));
  });

  it('with one keyed connection, Use AI refines without a pick', async () => {
    const { deps, target, finishGeneration } = setup({ mode: 'demand' }, { c1: 'k1' });
    finishGeneration();
    window.showInformationMessage!.mockResolvedValueOnce('Use AI');
    await offerGlossaryAi(deps, papers, target);
    expect(window.showQuickPick).not.toHaveBeenCalled();
    expect(target.refine).toHaveBeenCalledTimes(3);
  });

  it('in Automatic mode shows no message and refines with the picked connection', async () => {
    const { deps, target, finishGeneration, settings } = setup({ mode: 'auto', connectionId: 'c2' });
    finishGeneration();
    await offerGlossaryAi(deps, papers, target);
    expect(window.showInformationMessage).not.toHaveBeenCalled();
    expect(target.refine).toHaveBeenCalledTimes(3);
    expect(settings().glossary.connectionId).toBe('c2');
  });

  it('does nothing with mode Off or without a keyed connection', async () => {
    for (const { glossary, keys } of [{ glossary: { mode: 'off' as const }, keys: { c1: 'k1' } }, { glossary: { mode: 'demand' as const }, keys: {} }]) {
      const { deps, target, finishGeneration } = setup(glossary, keys);
      finishGeneration();
      await offerGlossaryAi(deps, papers, target);
      expect(target.refine).not.toHaveBeenCalled();
    }
    expect(window.showInformationMessage).not.toHaveBeenCalled();
  });

  it('before the first request ever, a modal tells what is sent and to which connection', async () => {
    const { deps, target, finishGeneration, state } = setup({ mode: 'auto', connectionId: 'c2' }, undefined, false);
    finishGeneration();
    window.showInformationMessage!.mockResolvedValueOnce(undefined);
    await offerGlossaryAi(deps, papers, target);
    const [message, options] = window.showInformationMessage!.mock.calls[0]!;
    expect(options).toEqual(expect.objectContaining({ modal: true }));
    expect(`${message} ${options.detail}`).toMatch(/OpenAI/);
    expect(options.detail).toMatch(/candidate|sentences/);
    expect(options.detail).toMatch(/PDF itself is never sent/);
    expect(target.refine).not.toHaveBeenCalled();

    window.showInformationMessage!.mockResolvedValueOnce('Continue');
    await offerGlossaryAi(deps, papers, target);
    expect(state.get(GLOSSARY_AI_NOTICE_KEY)).toBe(true);
    expect(target.refine).toHaveBeenCalledTimes(3);
    await offerGlossaryAi(deps, papers, target);
    expect(window.showInformationMessage).toHaveBeenCalledTimes(2);
  });

  it('lists the failures in one error message', async () => {
    const { deps, target, finishGeneration } = setup({ mode: 'auto' });
    finishGeneration();
    target.refine.mockImplementation(async (paperId: string) => {
      if (paperId === 'a') { return { ok: false, reason: 'quota' } as never; }
      if (paperId === 'b') { throw new Error('offline'); }
      return { ok: true };
    });
    await offerGlossaryAi(deps, papers, target);
    expect(window.showErrorMessage).toHaveBeenCalledTimes(1);
    expect(window.showErrorMessage!.mock.calls[0]![0]).toMatch(/Paper A.*quota.*Paper B.*offline/);
  });
});

describe('importPapers glossary offer', () => {
  const paper = (title: string): PaperRecord => ({ id: title, title, path: `/lib/${title}`, citeKey: title, status: 'unread' });
  const added = (title: string): ImportOutcome => ({ status: 'added', record: paper(title), needsReview: false, input: `/docs/${title}.pdf` });

  it('shows one message for three imported papers', async () => {
    const { deps } = setup({ mode: 'demand' });
    const registration = registerGlossaryOffer(deps);
    const services = {
      importer: { importPaths: jest.fn(async () => [added('A'), added('B'), added('C')]) },
      textLayers: { makeSearchable: jest.fn(async () => ({ status: 'not-needed' })), checkTextLayer: jest.fn(async () => undefined) },
      paperService: {},
      mutations: { paths: path },
      logger: { log: jest.fn(async () => {}), error: jest.fn(async () => {}) },
    } as never;
    const host = { port: { read: jest.fn(async () => ({})), refine: jest.fn(async () => ({ ok: true })) }, generateForAdded: jest.fn(async () => {}) } as any;
    registerPaperGlossaryHost(services, host);
    window.showInformationMessage!.mockImplementation(async (message: string) => (message.includes('glossary') ? 'Not now' : undefined));
    await importPapers(services, [vscode.Uri.file('/docs')]);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const offers = window.showInformationMessage!.mock.calls.filter(([message]) => String(message).includes('Generate the glossary'));
    expect(offers).toHaveLength(1);
    expect(offers[0]![0]).toContain('3 papers');
    registration.dispose();
  });
});
