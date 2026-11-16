/** paper.setFields in the list host: the edit goes through the paper service, then the details are sent again. */
import * as path from 'node:path';
import { answerListMessage } from '../../src/libraryUi/handlers';
import type { ListHostContext } from '../../src/libraryUi/handlers';

const PAPER = { id: 'p1', path: '/lib/papers/p1', title: 'T', citeKey: 'p1', status: 'unread', hasPdf: false };

function context(updated: unknown = PAPER) {
  const post = jest.fn(async (_message: unknown) => undefined);
  const notice = jest.fn();
  const logger = { log: jest.fn(async () => {}), error: jest.fn(async () => {}) };
  const paperService = { updatePaperFields: jest.fn(async (_id: string, _patch: unknown) => updated) };
  const deps = { pathOps: path, logger, paperService };
  const papers = async (ids: readonly string[]) => (ids.includes('p1') ? [PAPER] : []);
  const ctx = { deps, paths: () => ({ root: '/lib/papers' }), post, notice, papers } as unknown as ListHostContext;
  return { ctx, post, notice, paperService };
}

describe('paper.setFields', () => {
  it('writes the patch through the paper service and sends the details again', async () => {
    const { ctx, post, notice, paperService } = context();
    await answerListMessage(ctx, { type: 'paper.setFields', id: 'p1', fields: { year: 2001, journal: null } });
    expect(paperService.updatePaperFields).toHaveBeenCalledWith('p1', { fields: { year: 2001, journal: null } });
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: 'details', id: 'p1' }));
    expect(notice).not.toHaveBeenCalled();
  });

  it('tells the user when the paper is not in the library', async () => {
    const { ctx, notice } = context(null);
    await answerListMessage(ctx, { type: 'paper.setFields', id: 'p1', fields: { title: 'New' } });
    expect(notice).toHaveBeenCalledWith('error', expect.stringContaining('not in the library'));
  });

  it('ignores a patch with a key that cannot be edited', async () => {
    const { ctx, paperService } = context();
    await answerListMessage(ctx, { type: 'paper.setFields', id: 'p1', fields: { path: '/elsewhere' } });
    expect(paperService.updatePaperFields).not.toHaveBeenCalled();
  });
});
