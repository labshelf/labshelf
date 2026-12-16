/**
 * Tests that metadata.yaml — what the index is rebuilt from on every start —
 * carries every field the library shows, and that rewriting it after import
 * keeps the name of the file the user originally imported.
 */
import YAML from 'yaml';

import { BibtexService, createPaperRecord, parsePaperMetadata } from '@labshelf/core';
import type { IFileSystem, PaperRecord } from '@labshelf/core';

function memoryFs(initial: Record<string, string> = {}): IFileSystem & { files: Map<string, string> } {
  const files = new Map(Object.entries(initial));
  return {
    files,
    ensureDir: async () => undefined,
    writeText: async (p, content) => { files.set(p, content); },
    readText: async (p) => {
      const value = files.get(p);
      if (value === undefined) { throw new Error(`ENOENT ${p}`); }
      return value;
    },
    exists: async (p) => files.has(p),
  };
}

const paper = (overrides: Partial<PaperRecord> = {}): PaperRecord => ({
  id: 'imai1986', title: 'Efficient Algorithms', path: '/lib/papers/imai1986', citeKey: 'imai1986', status: 'unread', ...overrides,
});
const metadata = (fs: ReturnType<typeof memoryFs>) => YAML.parse(fs.files.get('/lib/papers/imai1986/metadata.yaml')!);

describe('BibTeXService.writePaperArtifacts', () => {
  it('writes the abstract, keywords and text layer so a restart does not drop them', async () => {
    const fs = memoryFs();
    const textLayer = { state: 'ocr' as const, ocrPages: 17, checkedAt: '2026-10-07T12:00:00.000Z' };

    await new BibtexService(fs).writePaperArtifacts('/lib/papers/imai1986', paper({
      summary: 'In this paper, we show…', keywords: ['graph search'], textLayer,
    }), '/Users/me/Downloads/artigo-comp.pdf');

    expect(metadata(fs)).toMatchObject({ summary: 'In this paper, we show…', keywords: ['graph search'], textLayer, source: 'artigo-comp.pdf' });
  });

  it('keeps the original source name when rewriting from the library copy', async () => {
    const fs = memoryFs({ '/lib/papers/imai1986/metadata.yaml': 'title: Old\nsource: artigo-comp.pdf\n' });

    await new BibtexService(fs).writePaperArtifacts('/lib/papers/imai1986', paper(), '/lib/papers/imai1986/paper.pdf');

    expect(metadata(fs).source).toBe('artigo-comp.pdf');
  });

  it('falls back to paper.pdf when there is no earlier name to keep', async () => {
    const fs = memoryFs({ '/lib/papers/imai1986/metadata.yaml': ':: not yaml' });

    await new BibtexService(fs).writePaperArtifacts('/lib/papers/imai1986', paper(), 'paper.pdf');

    expect(metadata(fs).source).toBe('paper.pdf');
  });

  it('writes the tags a browser save attaches', async () => {
    const fs = memoryFs();

    await new BibtexService(fs).writePaperArtifacts('/lib/papers/imai1986', paper({ tags: ['geometry', 'to-read'] }), 'paper.pdf');

    expect(metadata(fs)).toMatchObject({ tags: ['geometry', 'to-read'] });
  });

  it('keeps tags and hand-added keys (a note key included) when a surface that does not know them rewrites the sidecar', async () => {
    const fs = memoryFs({
      '/lib/papers/imai1986/metadata.yaml': 'title: Old\nstatus: unread\ntags: [geometry]\nnote: Cited in ch. 3\nrating: 5\n',
    });

    await new BibtexService(fs).writePaperArtifacts('/lib/papers/imai1986', paper({ status: 'done' }), 'paper.pdf');

    expect(metadata(fs)).toMatchObject({ title: 'Efficient Algorithms', status: 'done', tags: ['geometry'], note: 'Cited in ch. 3', rating: 5 });
  });

  it('clears tags when the record explicitly empties them, and keeps a foreign note key', async () => {
    const fs = memoryFs({ '/lib/papers/imai1986/metadata.yaml': 'title: Old\ntags: [geometry]\nnote: old\n' });

    await new BibtexService(fs).writePaperArtifacts('/lib/papers/imai1986', paper({ tags: [] }), 'paper.pdf');

    expect(metadata(fs)).not.toHaveProperty('tags');
    expect(metadata(fs)).toMatchObject({ note: 'old' });
  });

  it('never carries over a stale value for a field it owns', async () => {
    const fs = memoryFs({ '/lib/papers/imai1986/metadata.yaml': 'title: Old\ndoi: 10.1/old\nsummary: stale\n' });

    await new BibtexService(fs).writePaperArtifacts('/lib/papers/imai1986', paper(), 'paper.pdf');

    expect(metadata(fs)).not.toHaveProperty('doi');
    expect(metadata(fs)).not.toHaveProperty('summary');
  });

  it('writes the bib file line only when paper.pdf is in the folder', async () => {
    const withPdf = memoryFs({ '/lib/papers/imai1986/paper.pdf': 'PDF' });
    await new BibtexService(withPdf).writePaperArtifacts('/lib/papers/imai1986', paper(), 'paper.pdf');
    expect(withPdf.files.get('/lib/papers/imai1986/bib.bib')).toContain('file = {');

    // The browser saves a reference with no paper.pdf when it finds none: the
    // entry must not point LaTeX at a file that is not there.
    const noPdf = memoryFs();
    await new BibtexService(noPdf).writePaperArtifacts('/lib/papers/imai1986', paper(), 'paper.pdf');
    expect(noPdf.files.get('/lib/papers/imai1986/bib.bib')).not.toContain('file =');
  });

  it('writes numeric-looking strings quoted so they read back as the same string', async () => {
    const fs = memoryFs();

    await new BibtexService(fs).writePaperArtifacts('/lib/papers/imai1986', paper({ volume: '15', pages: '12' }), 'paper.pdf');

    const meta = parsePaperMetadata(fs.files.get('/lib/papers/imai1986/metadata.yaml')!)!;
    const record = createPaperRecord(meta, { id: 'imai1986', path: '/lib/papers/imai1986', hasPdf: false });
    expect(record.volume).toBe('15');
    expect(record.pages).toBe('12');
  });

  describe('pdfVersion', () => {
    const write = (fs: ReturnType<typeof memoryFs>, pdfVersion?: PaperRecord['pdfVersion']) =>
      new BibtexService(fs).writePaperArtifacts('/lib/papers/imai1986', paper(pdfVersion === undefined ? {} : { pdfVersion }), 'paper.pdf');

    it('writes the version a record carries and reads it back', async () => {
      const fs = memoryFs();
      await write(fs, 'accepted');
      expect(metadata(fs).pdfVersion).toBe('accepted');
      const meta = parsePaperMetadata(fs.files.get('/lib/papers/imai1986/metadata.yaml')!)!;
      expect(createPaperRecord(meta, { id: 'imai1986', path: '/lib/papers/imai1986', hasPdf: true }).pdfVersion).toBe('accepted');
    });

    it('replaces the file value with the record value', async () => {
      const fs = memoryFs({ '/lib/papers/imai1986/metadata.yaml': 'title: Old\npdfVersion: preprint\n' });
      await write(fs, 'published');
      expect(metadata(fs).pdfVersion).toBe('published');
    });

    it('keeps the file value when the record does not know the version', async () => {
      const fs = memoryFs({ '/lib/papers/imai1986/metadata.yaml': 'title: Old\npdfVersion: preprint\n' });
      await write(fs);
      expect(metadata(fs).pdfVersion).toBe('preprint');
    });

    it('removes the key when the record says the version is unknown', async () => {
      const fs = memoryFs({ '/lib/papers/imai1986/metadata.yaml': 'title: Old\npdfVersion: preprint\n' });
      await write(fs, null);
      expect(metadata(fs)).not.toHaveProperty('pdfVersion');
    });

    it('writes none for a library file that never had one', async () => {
      const fs = memoryFs();
      await write(fs);
      expect(metadata(fs)).not.toHaveProperty('pdfVersion');
    });
  });

  describe('pdfRequestedAt', () => {
    const write = (fs: ReturnType<typeof memoryFs>, pdfRequestedAt?: PaperRecord['pdfRequestedAt']) =>
      new BibtexService(fs).writePaperArtifacts('/lib/papers/imai1986', paper(pdfRequestedAt === undefined ? {} : { pdfRequestedAt }), 'paper.pdf');

    it('writes the day a record carries and reads it back', async () => {
      const fs = memoryFs();
      await write(fs, '2026-10-15');
      expect(metadata(fs).pdfRequestedAt).toBe('2026-10-15');
      const meta = parsePaperMetadata(fs.files.get('/lib/papers/imai1986/metadata.yaml')!)!;
      expect(createPaperRecord(meta, { id: 'imai1986', path: '/lib/papers/imai1986', hasPdf: false }).pdfRequestedAt).toBe('2026-10-15');
    });

    it('keeps the file value when the record does not know the day', async () => {
      const fs = memoryFs({ '/lib/papers/imai1986/metadata.yaml': 'title: Old\npdfRequestedAt: 2026-10-01\n' });
      await write(fs);
      expect(metadata(fs).pdfRequestedAt).toBe('2026-10-01');
    });

    it('removes the key when the record says null', async () => {
      const fs = memoryFs({ '/lib/papers/imai1986/metadata.yaml': 'title: Old\npdfRequestedAt: 2026-10-01\n' });
      await write(fs, null);
      expect(metadata(fs)).not.toHaveProperty('pdfRequestedAt');
    });

    it('writes none for a library file that never had one', async () => {
      const fs = memoryFs();
      await write(fs);
      expect(metadata(fs)).not.toHaveProperty('pdfRequestedAt');
    });
  });
});

describe('BibTeXService.writePaperArtifacts statusChangedAt', () => {
  it('writes statusChangedAt and reads it back', async () => {
    const fs = memoryFs();
    await new BibtexService(fs).writePaperArtifacts('/lib/papers/imai1986', paper({ statusChangedAt: '2026-10-15T10:00:00.000Z' }), 'paper.pdf');

    expect(metadata(fs).statusChangedAt).toBe('2026-10-15T10:00:00.000Z');
    const meta = parsePaperMetadata(fs.files.get('/lib/papers/imai1986/metadata.yaml')!)!;
    expect(createPaperRecord(meta, { id: 'imai1986', path: '/lib/papers/imai1986', hasPdf: false }).statusChangedAt).toBe('2026-10-15T10:00:00.000Z');
  });

  it('writes no statusChangedAt key when the paper has none', async () => {
    const fs = memoryFs();
    await new BibtexService(fs).writePaperArtifacts('/lib/papers/imai1986', paper(), 'paper.pdf');

    expect(metadata(fs)).not.toHaveProperty('statusChangedAt');
  });
});

describe('BibTeXService.writePaperArtifacts for items of every kind', () => {
  const FOLDER = '/lib/papers/imai1986';
  const FILE = `${FOLDER}/metadata.yaml`;
  const source = { kind: 'repo' as const, origin: 'https://github.com/ana/tool', commit: 'a'.repeat(40), tag: 'v1' };
  const read = (fs: ReturnType<typeof memoryFs>): PaperRecord =>
    createPaperRecord(parsePaperMetadata(fs.files.get(FILE)!)!, { id: 'imai1986', path: FOLDER, hasPdf: false });
  const write = (fs: ReturnType<typeof memoryFs>, record: PaperRecord) => new BibtexService(fs).writePaperArtifacts(FOLDER, record, `${FOLDER}/paper.pdf`);
  const rewrite = async (text: string, change: Partial<PaperRecord> = {}): Promise<string> => {
    const fs = memoryFs({ [FILE]: text });
    await write(fs, { ...read(fs), ...change });
    return fs.files.get(FILE)!;
  };

  it('rewrites the metadata.yaml of a paper byte for byte', async () => {
    const text = [
      'title: Efficient Algorithms', 'authors:', '  - Hiroshi Imai', 'year: 1986', `path: ${FOLDER}`, 'citekey: imai1986', 'status: done',
      'source: artigo-comp.pdf', 'doi: 10.1/x', 'tags:', '  - geometry', 'statusChangedAt: 2026-10-15T10:00:00.000Z', 'description: |', '  my own', '  note', 'rating: 5', '',
    ].join('\n');

    expect(await rewrite(text)).toBe(text);
  });

  it('writes no kind for a paper', async () => {
    const fs = memoryFs();
    await write(fs, paper({ kind: 'paper' }));

    expect(metadata(fs)).not.toHaveProperty('kind');
  });

  it('writes kind, description and source, reads them back and keeps the bytes on the next rewrite', async () => {
    const fs = memoryFs();
    const fields = { kind: 'repo' as const, description: 'A tool', descriptionBy: 'ai:haiku', source };
    await write(fs, paper(fields));
    const first = fs.files.get(FILE)!;

    expect(metadata(fs)).toMatchObject({ kind: 'repo', sourceIdentity: { origin: source.origin, commit: source.commit, tag: 'v1' } });
    expect(metadata(fs).sourceIdentity).not.toHaveProperty('kind');
    expect(read(fs)).toMatchObject(fields);
    expect(await rewrite(first)).toBe(first);
  });

  it('keeps them when a record that does not know them changes the status', async () => {
    const fs = memoryFs();
    await write(fs, paper({ kind: 'repo', description: 'A tool', descriptionBy: 'user', source }));
    await write(fs, paper({ status: 'done' }));

    expect(read(fs)).toMatchObject({ status: 'done', kind: 'repo', description: 'A tool', descriptionBy: 'user', source });
  });

  it('keeps the imported file name in source beside sourceIdentity', async () => {
    const identity = { origin: source.origin, commit: source.commit };
    const text = YAML.stringify({ title: 'T', source: 'tool.zip', kind: 'repo', sourceIdentity: identity });

    expect(YAML.parse(await rewrite(text, { status: 'done' }))).toMatchObject({ status: 'done', source: 'tool.zip', sourceIdentity: identity });
    const moved = { ...source, commit: 'b'.repeat(40) };
    const { kind: _kind, ...fields } = moved;
    expect(YAML.parse(await rewrite(text, { source: moved }))).toMatchObject({ source: 'tool.zip', sourceIdentity: fields });
  });

  it('drops sourceIdentity when the kind changes, and keeps the file name', async () => {
    const text = YAML.stringify({ title: 'T', source: 'tool.zip', kind: 'repo', sourceIdentity: { origin: source.origin, commit: source.commit } });
    const after = YAML.parse(await rewrite(text, { kind: 'paper', source: undefined }));

    expect(after.source).toBe('tool.zip');
    expect(after).not.toHaveProperty('kind');
    expect(after).not.toHaveProperty('sourceIdentity');
  });

  it('keeps an unknown kind and its source block', async () => {
    const text = 'title: T\nkind: podcast\nsourceIdentity:\n  feed: https://a.org/feed\n';
    const after = YAML.parse(await rewrite(text, { status: 'done' }));

    expect(after).toMatchObject({ status: 'done', kind: 'podcast', sourceIdentity: { feed: 'https://a.org/feed' } });
  });

  it('keeps an invalid source block and the keys a newer version added to a valid one', async () => {
    const invalid = YAML.parse(await rewrite('title: T\nkind: repo\nsourceIdentity:\n  origin: nowhere\n'));
    expect(invalid.sourceIdentity).toEqual({ origin: 'nowhere' });

    const newer = { origin: source.origin, commit: source.commit, submodules: true };
    expect(YAML.parse(await rewrite(YAML.stringify({ title: 'T', kind: 'repo', sourceIdentity: newer }))).sourceIdentity).toEqual(newer);
  });

  it('keeps unknown keys of the source block when a known field changes', async () => {
    const text = YAML.stringify({ title: 'T', kind: 'repo', sourceIdentity: { origin: source.origin, submodules: true, commit: source.commit, tag: 'v1' } });
    const { tag: _tag, ...untagged } = source;
    const after = YAML.parse(await rewrite(text, { source: { ...untagged, commit: 'b'.repeat(40) } }));

    expect(after.sourceIdentity).toEqual({ origin: source.origin, submodules: true, commit: 'b'.repeat(40) });
  });

  it('keeps unknown keys of the dataset files whose path and content stay', async () => {
    const file = (path: string, digit: string) => ({ path, bytes: 1, sha256: digit.repeat(64), stored: true });
    const text = YAML.stringify({ title: 'T', kind: 'dataset', sourceIdentity: { files: [{ ...file('data/a', 'a'), rows: 7, columns: ['x'] }, { ...file('data/b', 'b'), rows: 8 }], schema: 2 } });
    const after = YAML.parse(await rewrite(text, { source: { kind: 'dataset', files: [file('data/b', 'c'), { ...file('data/a', 'a'), bytes: 2 }] } }));

    expect(after.sourceIdentity).toEqual({ files: [file('data/b', 'c'), { ...file('data/a', 'a'), bytes: 2, rows: 7 }], schema: 2 });
  });

  it('keeps an explicit kind: paper as it is', async () => {
    expect(await rewrite('title: T\nkind: paper\n', { status: 'done' })).toContain('\nkind: paper\n');
    expect(await rewrite('title: T\nkind: paper\n', { kind: 'paper' })).toContain('\nkind: paper\n');
    expect(YAML.parse(await rewrite('title: T\nkind: paper\n', { kind: 'book' })).kind).toBe('book');
  });

  it('replaces the description with its author, and removes both for an empty one', async () => {
    const text = 'title: T\ndescription: Old\ndescriptionBy: ai:haiku\n';

    const replaced = YAML.parse(await rewrite(text, { description: 'New\nline', descriptionBy: undefined }));
    expect(replaced.description).toBe('New line');
    expect(replaced).not.toHaveProperty('descriptionBy');

    const cleared = YAML.parse(await rewrite(text, { description: '' }));
    expect(cleared).not.toHaveProperty('description');
    expect(cleared).not.toHaveProperty('descriptionBy');
  });

  it('refuses to write source details that are not valid', async () => {
    const fs = memoryFs();
    const origin = 'https://ana:secret@github.com/ana/tool';

    await expect(write(fs, paper({ kind: 'repo', source: { ...source, origin } }))).rejects.toThrow(/not valid/);
    expect(fs.files.has(FILE)).toBe(false);
  });
});
