/** Checks manual Glossary editing through the Spaces transport.
 * @jest-environment jsdom
 */
import { mountSpaceGlossary } from '../../../../src/spaces/dom/mountSpaceGlossary.js';
import type { OverviewContext, SpaceSnapshot } from '../../../../src/spaces/dom/mountOverview.js';
import type { HostToSpaces, SpacesToHost } from '../../../../src/spaces/spacesProtocol.js';

function snapshot(): SpaceSnapshot {
  return { type: 'space', space: { id: 'study', name: 'Study', papers: [], folders: [], projects: [], dates: [], extra: {},
    invalid: { folders: [], papers: [], projects: [], dates: [] } }, overview: { timeline: [], projects: [], desk: [] },
    papers: { folders: [], papers: [] }, projects: [], glossary: { terms: [
      { id: 'one', term: 'First', definition: 'Definition', symbol: ' X ', source: { paperId: 'paper', page: 4, extra: {} }, extra: {} },
      { id: 'two', term: 'Second', definition: 'Other meaning', symbol: 'x', extra: {} }] } };
}
function mount(data = snapshot()) {
  const sent: SpacesToHost[] = [];
  const listeners = new Set<(m: HostToSpaces) => void>();
  const ctx: OverviewContext = { data, readOnly: !!data.readOnlyReason, end: {
    post: m => sent.push(m), subscribe: fn => { listeners.add(fn); return () => { listeners.delete(fn); }; } } };
  const root = document.createElement('div'); document.body.append(root);
  const body = mountSpaceGlossary(root, ctx);
  return { root, sent, ...body, subscriptions: () => listeners.size, receive: (m: HostToSpaces) => [...listeners].forEach(fn => fn(m)) };
}
function click(text: string, scope: ParentNode = document) {
  const button = [...scope.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === text)!;
  expect(button).toBeDefined(); button.click();
}
function field(name: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
  input.value = value; input.dispatchEvent(new Event('input', { bubbles: true }));
}
const submit = () => document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
afterEach(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); document.body.replaceChildren(); });

test('requires term and definition before saving a draft', () => {
  const c = mount(); click('Add term'); submit(); field('term', 'Term'); submit();
  expect(c.sent.some(m => m.type === 'addTerm')).toBe(false);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('definition');
  field('definition', 'Definition'); submit();
  expect(c.sent).toContainEqual({ type: 'addTerm', id: 'study', term: { term: 'Term', definition: 'Definition' } });
  c.dispose();
});

test('edits a term with its source and opens that paper', () => {
  const c = mount(); click('paper, p. 4');
  expect(c.sent).toContainEqual({ type: 'openPaper', paperId: 'paper' });
  click('Edit'); field('definition', 'Edited'); submit();
  expect(c.sent).toContainEqual({ type: 'updateTerm', id: 'study', termId: 'one',
    term: { term: 'First', definition: 'Edited', symbol: 'X', source: { paperId: 'paper', page: 4 } } });
  c.dispose();
});

test('flags every term sharing a normalized symbol and has no planned placeholder', () => {
  const c = mount(); expect(c.root.querySelectorAll('.gl-term.conflict')).toHaveLength(2);
  for (const row of c.root.querySelectorAll('.gl-term')) expect(row.textContent).toContain('symbol');
  expect(c.root.querySelectorAll('[aria-disabled="true"]')).toHaveLength(0);
  expect(c.root.textContent).not.toContain('Find suggestions');
  expect(c.root.textContent).not.toContain('Generate labshelf-glossary.tex');
  expect(c.sent).toEqual([{ type: 'listPapers' }]); c.dispose();
});

test('selects source from host papers and validates optional page', () => {
  const c = mount(); click('Add term');
  expect(c.sent).toContainEqual({ type: 'listPapers' });
  c.receive({ type: 'papers', items: [{ id: 'chosen', title: 'A paper', authors: [], status: 'unread', missing: false }] });
  const select = document.querySelector<HTMLSelectElement>('[name="paperId"]')!;
  select.value = 'chosen'; select.dispatchEvent(new Event('change', { bubbles: true }));
  field('term', 'Term'); field('definition', 'Meaning'); field('page', '0'); submit();
  expect(c.sent.some(m => m.type === 'addTerm')).toBe(false);
  field('page', '9'); submit();
  expect(c.sent).toContainEqual({ type: 'addTerm', id: 'study', term: { term: 'Term', definition: 'Meaning', source: { paperId: 'chosen', page: 9 } } });
  c.dispose();
});

test('requires confirmation to delete and closes it on disposal', () => {
  const c = mount(); click('Delete');
  expect(c.sent.some(m => m.type === 'removeTerm')).toBe(false);
  click('Cancel'); click('Delete'); click('Delete', document.querySelector('[role="alertdialog"]')!);
  expect(c.sent).toContainEqual({ type: 'removeTerm', id: 'study', termId: 'one' });
  click('Delete'); c.dispose(); expect(document.querySelector('[role="alertdialog"]')).toBeNull();
});

test('preserves drafts on update but blocks writes and closes dialogs when read-only', () => {
  const c = mount(); click('Add term'); field('term', 'Draft'); c.update(snapshot());
  expect(document.querySelector<HTMLInputElement>('[name="term"]')?.value).toBe('Draft');
  c.update({ ...snapshot(), glossary: { ...snapshot().glossary, readOnlyReason: 'Cannot read glossary' } });
  expect(document.querySelector('[role="dialog"]')).toBeNull(); click('Add term'); click('Edit'); click('Delete');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(c.root.textContent).toContain('Cannot read glossary'); c.dispose();
});


test('unlocks edits after a readable glossary snapshot arrives', () => {
  const data = snapshot(); data.glossary.readOnlyReason = 'Cannot read glossary';
  const c = mount(data); click('Add term'); expect(document.querySelector('form')).toBeNull();
  c.update(snapshot()); click('Add term'); expect(document.querySelector('form')).not.toBeNull(); c.dispose();
});

test('retains missing source on edit but preserves an explicit clear during picker refresh', () => {
  const c = mount(); click('Edit');
  expect(document.querySelector<HTMLSelectElement>('[name="paperId"]')?.value).toBe('paper');
  expect(document.querySelector('select')?.textContent).not.toContain('Not in your Library');
  c.receive({ type: 'papers', items: [] });
  expect(document.querySelector('select')?.textContent).toContain('Not in your Library');
  const paper = document.querySelector<HTMLSelectElement>('[name="paperId"]')!;
  paper.value = ''; paper.dispatchEvent(new Event('change'));
  c.receive({ type: 'papers', items: [] }); submit();
  expect(c.sent).toContainEqual({ type: 'updateTerm', id: 'study', termId: 'one',
    term: { term: 'First', definition: 'Definition', symbol: 'X' } });
  click('Add term'); expect(c.subscriptions()).toBe(2); c.dispose(); expect(c.subscriptions()).toBe(0);
});


test('resolves sources across the Library without treating papers outside the Space as missing', () => {
  const c = mount();
  expect(c.sent).toContainEqual({ type: 'listPapers' });
  expect(c.root.textContent).not.toContain('Not in your Library');
  click('Add term'); field('term', 'Draft');
  c.receive({ type: 'papers', items: [{ id: 'paper', title: 'Outside the Space', authors: [], status: 'unread', missing: false }] });
  expect(c.root.textContent).toContain('Outside the Space, p. 4');
  expect(c.root.textContent).not.toContain('Not in your Library');
  expect(document.querySelector<HTMLInputElement>('[name="term"]')?.value).toBe('Draft');
  click('Outside the Space, p. 4');
  expect(c.sent).toContainEqual({ type: 'openPaper', paperId: 'paper' });
  c.receive({ type: 'papers', items: [] });
  expect(c.root.textContent).toContain('Not in your Library'); c.dispose();
  c.receive({ type: 'papers', items: [] }); expect(c.root.childElementCount).toBe(0);
});

function viewSnapshot(): SpaceSnapshot {
  const data = snapshot();
  data.space.papers = [{ id: 'p1' } as never, { id: 'p2' } as never];
  data.space.projects = ['proj'] as never;
  data.projects = [{ projectId: 'proj', title: 'Thesis' } as never];
  const adopted = { id: 'own', term: 'Momentum', definition: 'Live meaning', symbol: '\\beta', origin: 'auto' as const,
    source: { paperId: 'p1', page: 2, termId: 'm1', extra: {} }, extra: {} };
  const lrA = { id: 'lr1', term: 'learning rate', definition: 'Step size', symbol: '\\eta', origin: 'auto' as const, extra: {} };
  const lrB = { id: 'lr2', term: 'Learning rate', definition: 'Step', symbol: '\\eta', origin: 'ai' as const, extra: {} };
  const lrC = { id: 'lr3', term: 'learning rate', definition: 'Size', symbol: '\\alpha', extra: {} };
  const loss = { id: 'l1', term: 'loss', definition: 'Objective', extra: {} };
  data.glossary = { terms: [...data.glossary.terms, adopted], view: {
    own: [...data.glossary.terms.map(entry => ({ entry, live: false })), { entry: adopted, live: true }],
    suggestions: [
      { key: 'learning rate', label: 'learning rate', sources: [
        { sourceId: 'p1', label: 'Paper One', entry: lrA }, { sourceId: 'p2', label: 'Paper Two', entry: lrB }, { sourceId: 'proj', label: 'Thesis', entry: lrC }],
        symbols: [{ symbol: '\\eta', count: 2 }, { symbol: '\\alpha', count: 1 }] },
      { key: 'loss', label: 'loss', sources: [{ sourceId: 'p2', label: 'Paper Two', entry: loss }], symbols: [] }] } };
  return data;
}

test('lists suggestion groups with counts; Adopt posts adoptTerm and Hide posts hideSuggestion', () => {
  const c = mount(viewSnapshot());
  const section = c.root.querySelector<HTMLElement>('[aria-label="Suggestions from papers and projects"]')!;
  expect(section).not.toBeNull();
  expect(section.textContent).toContain('Suggestions from papers and projects');
  const groups = [...section.querySelectorAll<HTMLElement>('.gl-sug')];
  expect(groups).toHaveLength(2);
  expect(groups[0]!.querySelector('.gl-sug-label')!.textContent).toBe('learning rate — \\eta in 2 sources, \\alpha in 1');
  expect(groups[1]!.querySelector('.gl-sug-label')!.textContent).toBe('loss — in 1 paper');
  click('Adopt', groups[0]!);
  expect(c.sent).toContainEqual({ type: 'adoptTerm', id: 'study', sourceId: 'p1', termId: 'lr1' });
  click('Adopt this', groups[0]!.querySelectorAll('.gl-sug-source')[1]!);
  expect(c.sent).toContainEqual({ type: 'adoptTerm', id: 'study', sourceId: 'p2', termId: 'lr2' });
  click('Hide', groups[1]!);
  expect(c.sent).toContainEqual({ type: 'hideSuggestion', id: 'study', key: 'loss', label: 'loss' });
  click('Paper Two', groups[1]!);
  expect(c.sent).toContainEqual({ type: 'openPaper', paperId: 'p2' });
  click('Thesis', groups[0]!);
  expect(c.sent).toContainEqual({ type: 'openProject', projectId: 'proj' });
  expect(groups[0]!.textContent).toContain('AI');
  c.dispose();
});

test('an adopted term links its source and edits post overrideTerm; others still post updateTerm', () => {
  const c = mount(viewSnapshot());
  c.receive({ type: 'papers', items: [{ id: 'p1', title: 'Paper One', authors: [], status: 'unread', missing: false }] });
  const rows = [...c.root.querySelectorAll<HTMLElement>('.gl-term')];
  const own = rows.find(row => row.textContent!.includes('Momentum'))!;
  expect(own.querySelector('.gl-badge')?.textContent).toBe('Auto');
  click('From Paper One, p. 2', own);
  expect(c.sent).toContainEqual({ type: 'openPaper', paperId: 'p1' });
  expect(rows.find(row => row.textContent!.includes('Second'))!.querySelector('.gl-badge')?.textContent).toBe('Yours');
  click('Edit', own);
  expect(document.querySelector('[name="paperId"]')).toBeNull();
  field('definition', 'My meaning'); submit();
  expect(c.sent).toContainEqual({ type: 'overrideTerm', id: 'study', termId: 'own', patch: { definition: 'My meaning' } });
  expect(c.sent.some(m => m.type === 'updateTerm')).toBe(false);
  click('Edit', rows.find(row => row.textContent!.includes('Second'))!);
  field('definition', 'Changed'); submit();
  expect(c.sent).toContainEqual({ type: 'updateTerm', id: 'study', termId: 'two', term: { term: 'Second', definition: 'Changed', symbol: 'x' } });
  c.dispose();
});

test('blocks adopt and hide while read-only and says when there are no suggestions', () => {
  const data = viewSnapshot(); data.readOnlyReason = 'Read only';
  const c = mount(data);
  click('Adopt', c.root.querySelector('.gl-sug')!); click('Hide', c.root.querySelector('.gl-sug')!);
  expect(c.sent.some(m => m.type === 'adoptTerm' || m.type === 'hideSuggestion')).toBe(false);
  c.update(snapshot());
  expect(c.root.textContent).toContain('No suggestions yet.');
  c.dispose();
});
