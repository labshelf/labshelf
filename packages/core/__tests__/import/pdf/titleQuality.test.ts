/** Unit tests for telling real titles from filenames and placeholders in PDF metadata. */

import { deriveUsableTitle, normalizeAuthors, normalizeTitle } from '@labshelf/core';

describe('usableTitle', () => {
  it('rejects a filename left in Info.Title by the producer', () => {
    expect(deriveUsableTitle('15200863156991 1..46 - 28383.pdf')).toBeUndefined();
    expect(deriveUsableTitle('Microsoft Word - manuscript_final.doc')).toBeUndefined();
  });

  it('rejects the window title a viewer stamps on a page printed from it', () => {
    expect(deriveUsableTitle('PDF.js viewer')).toBeUndefined();
    expect(deriveUsableTitle('Adobe Acrobat Reader')).toBeUndefined();
    expect(deriveUsableTitle('Viewer-Based Rendering of Large PDF Archives')).toBeDefined();
  });

  it('rejects placeholder and numeric job names', () => {
    expect(deriveUsableTitle('Untitled')).toBeUndefined();
    expect(deriveUsableTitle('No Job Name')).toBeUndefined();
    expect(deriveUsableTitle('1520-0863 12 3 4455')).toBeUndefined();
  });

  it('rejects a long unbroken slug', () => {
    expect(deriveUsableTitle('a'.repeat(60))).toBeUndefined();
  });

  it('keeps a genuine paper title', () => {
    const title = 'Attention Is All You Need';
    expect(deriveUsableTitle(title)).toBe(title);
  });
});

describe('normalizeTitle', () => {
  it('turns a file slug into words but keeps the hyphens of a written title', () => {
    expect(normalizeTitle('nonlinear-damping_pendula')).toBe('nonlinear damping pendula');
    expect(normalizeTitle('Análise não-linear de  pêndulos')).toBe('Análise não-linear de pêndulos');
  });
});

describe('normalizeAuthors', () => {
  it('splits two full names joined by a comma, but not a surname-first name', () => {
    expect(normalizeAuthors('João Ávila, Inês Conceição')).toEqual(['João Ávila', 'Inês Conceição']);
    expect(normalizeAuthors('Lee, Ann')).toEqual(['Lee, Ann']);
  });
});
