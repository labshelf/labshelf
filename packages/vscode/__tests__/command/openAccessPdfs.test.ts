/** Find open-access PDFs: the finder and the attach step are injected, so no network and no library are involved. */
import { findOpenAccessPdfs } from '../../src/command/openAccessPdfs';

const PDF = new TextEncoder().encode('%PDF-1.7\nfound\n%%EOF\n');

type Paper = { id: string; title: string; doi?: string | undefined };
const papers: Paper[] = [
  { id: 'p1', title: 'First', doi: '10.1/a' },
  { id: 'p2', title: 'Second', doi: '10.1/b' },
  { id: 'p3', title: 'Third', doi: '10.1/c' },
];

function deps(over: Partial<Parameters<typeof findOpenAccessPdfs>[0]> = {}) {
  const find = jest.fn(async (_doi: string, _signal: AbortSignal): Promise<Uint8Array | undefined> => PDF);
  const attach = jest.fn(async (_id: string, _pdf: Uint8Array): Promise<void> => undefined);
  const signal = new AbortController().signal;
  return { find, attach, signal, all: { papers, find, attach, signal, ...over } };
}

describe('findOpenAccessPdfs', () => {
  it('7.3a looks each paper up by its DOI and attaches the PDF found to that paper', async () => {
    const d = deps({ find: jest.fn(async (doi: string) => (doi === '10.1/b' ? PDF : undefined)) });
    d.all.attach = d.attach;
    const result = await findOpenAccessPdfs(d.all);
    expect(d.attach).toHaveBeenCalledTimes(1);
    expect(d.attach).toHaveBeenCalledWith('p2', PDF);
    expect(result).toEqual({ found: 1, missing: 2 });
  });

  it('7.3a attaches every PDF the finder returns and reports the counts', async () => {
    const d = deps();
    const result = await findOpenAccessPdfs(d.all);
    expect(d.find.mock.calls.map(([doi]) => doi).sort()).toEqual(['10.1/a', '10.1/b', '10.1/c']);
    expect(d.attach.mock.calls.map(([id]) => id).sort()).toEqual(['p1', 'p2', 'p3']);
    expect(result).toEqual({ found: 3, missing: 0 });
  });

  it('A9 counts papers the finder has no PDF for as missing and attaches nothing for them', async () => {
    const d = deps({ find: jest.fn(async () => undefined) });
    d.all.attach = d.attach;
    const result = await findOpenAccessPdfs(d.all);
    expect(d.attach).not.toHaveBeenCalled();
    expect(result).toEqual({ found: 0, missing: 3 });
  });

  it('7.3a hands the caller\'s abort signal to the finder', async () => {
    const d = deps();
    await findOpenAccessPdfs(d.all);
    for (const [, signal] of d.find.mock.calls) { expect(signal).toBe(d.signal); }
  });

  it('A9 does not ask the finder about a paper without a DOI and attaches nothing to it', async () => {
    const d = deps({ papers: [{ id: 'n1', title: 'No DOI' }, { id: 'p1', title: 'First', doi: '10.1/a' }] });
    const result = await findOpenAccessPdfs(d.all);
    expect(d.find).toHaveBeenCalledTimes(1);
    expect(d.find).toHaveBeenCalledWith('10.1/a', d.signal);
    expect(d.attach.mock.calls.map(([id]) => id)).toEqual(['p1']);
    expect(result.found).toBe(1);
  });

  it('7.3a resolves { found: 0, missing: 0 } for no papers and never calls the finder', async () => {
    const d = deps({ papers: [] });
    expect(await findOpenAccessPdfs(d.all)).toEqual({ found: 0, missing: 0 });
    expect(d.find).not.toHaveBeenCalled();
  });

  it('7.3a reports progress up to the total with the title of each paper', async () => {
    const onProgress = jest.fn();
    const d = deps({ onProgress });
    await findOpenAccessPdfs(d.all);
    const calls = onProgress.mock.calls as Array<[number, number, string]>;
    expect(calls.length).toBeGreaterThanOrEqual(3);
    expect(calls.every(([, total]) => total === 3)).toBe(true);
    expect(calls[calls.length - 1]![0]).toBe(3);
    const dones = calls.map(([done]) => done);
    expect(dones).toEqual([...dones].sort((a, b) => a - b));
    const titles = new Set(calls.map(([, , title]) => title));
    for (const title of ['First', 'Second', 'Third']) { expect(titles.has(title)).toBe(true); }
  });

  it('7.3a keeps going when the finder fails for one paper and counts it as missing', async () => {
    const d = deps({ find: jest.fn(async (doi: string) => { if (doi === '10.1/a') { throw new Error('offline'); } return PDF; }) });
    d.all.attach = d.attach;
    const result = await findOpenAccessPdfs(d.all);
    expect(d.attach.mock.calls.map(([id]) => id).sort()).toEqual(['p2', 'p3']);
    expect(result).toEqual({ found: 2, missing: 1 });
  });

  it('7.3a stops asking the finder once the signal is aborted', async () => {
    const controller = new AbortController();
    const find = jest.fn(async (): Promise<Uint8Array | undefined> => { controller.abort(); return PDF; });
    const d = deps({ find, signal: controller.signal });
    await findOpenAccessPdfs(d.all).catch(() => undefined);
    expect(find).toHaveBeenCalledTimes(1);
  });

  it('7.3a does not call the finder when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const d = deps({ signal: controller.signal });
    await findOpenAccessPdfs(d.all).catch(() => undefined);
    expect(d.find).not.toHaveBeenCalled();
    expect(d.attach).not.toHaveBeenCalled();
  });
});
