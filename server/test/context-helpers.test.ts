import { describe, it, expect } from 'vitest';
import { ContextAttachmentsInput, ContextPath } from '@devdigest/shared';
import {
  applyBudget,
  categoryOf,
  isDocFile,
  resolveDocList,
  specEntry,
  truncateToTokens,
} from '../src/modules/context/helpers.js';
import { TRUNCATION_MARKER } from '../src/modules/context/constants.js';

/** Project Context pure helpers (specs/project-context/spec.md). */
const chars = (s: string) => s.length;

describe('categoryOf (AC-3)', () => {
  it.each([
    ['specs/a.md', 'specs'],
    ['server/spec/x.md', 'specs'],
    ['docs/b.md', 'docs'],
    ['a/doc/b.mdx', 'docs'],
    ['insights/x.md', 'insights'],
    ['LEARNINGS.md', 'insights'],
    ['src/LEARNINGS.md', 'insights'],
    ['README.md', 'other'],
    ['src/specs.md', 'other'],
  ])('%s → %s', (path, cat) => {
    expect(categoryOf(path)).toBe(cat);
  });

  it('first matching rule wins', () => {
    expect(categoryOf('docs/specs/x.md')).toBe('specs');
    expect(categoryOf('insights/LEARNINGS.md')).toBe('insights');
    expect(categoryOf('docs/LEARNINGS.md')).toBe('docs');
  });

  it('is case-insensitive', () => {
    expect(categoryOf('Docs/README.MD')).toBe('docs');
    expect(categoryOf('SPECS/a.md')).toBe('specs');
    expect(categoryOf('learnings.MD')).toBe('insights');
  });
});

describe('isDocFile', () => {
  it('matches .md / .mdx case-insensitively only', () => {
    expect(isDocFile('a.md')).toBe(true);
    expect(isDocFile('a.MDX')).toBe(true);
    expect(isDocFile('a.txt')).toBe(false);
    expect(isDocFile('md')).toBe(false);
  });
});

describe('resolveDocList (AC-35)', () => {
  it('keeps own first, then inherited, and dedupes at the first position', () => {
    expect(
      resolveDocList(['b.md', 'a.md'], [{ path: 'c.md' }, { path: 'a.md' }, { path: 'd.md' }, { path: 'c.md' }]),
    ).toEqual(['b.md', 'a.md', 'c.md', 'd.md']);
  });
});

describe('specEntry (AC-37)', () => {
  it('starts with the path line and a blank line', () => {
    expect(specEntry('specs/a.md', 'BODY')).toBe('path: specs/a.md\n\nBODY');
  });
});

describe('truncateToTokens (AC-39)', () => {
  it('returns the text unchanged when it fits', () => {
    expect(truncateToTokens('abcd', 4, chars)).toEqual({ text: 'abcd', truncated: false });
  });

  it('cuts to at most max tokens and appends the marker', () => {
    const r = truncateToTokens('x'.repeat(100), 30, chars);
    expect(r.truncated).toBe(true);
    expect(r.text).toBe(`${'x'.repeat(30)}\n${TRUNCATION_MARKER}`);
  });
});

describe('applyBudget (AC-40)', () => {
  it('skips the overflowing entry and every entry after it', () => {
    const entries = [
      { path: 'a', text: 'x'.repeat(4) },
      { path: 'b', text: 'x'.repeat(5) },
      { path: 'c', text: 'x'.repeat(1) },
    ];
    const r = applyBudget(entries, 8, chars);
    expect(r.sent.map((e) => e.path)).toEqual(['a']);
    expect(r.skipped.map((e) => e.path)).toEqual(['b', 'c']);
    expect(r.tokens).toBe(4);
  });

  it('sends everything within the budget', () => {
    const r = applyBudget([{ path: 'a', text: 'xx' }], 2, chars);
    expect(r).toMatchObject({ skipped: [], tokens: 2 });
  });
});

describe('ContextPath (AC-32)', () => {
  it.each(['specs/a.md', 'a.mdx', 'Docs/README.MD', 'a b/c.md'])('accepts %s', (p) => {
    expect(ContextPath.safeParse(p).success).toBe(true);
  });

  it.each([
    ['empty', ''],
    ['absolute', '/etc/a.md'],
    ['backslash-absolute', '\\a.md'],
    ['drive letter', 'C:\\x.md'],
    ['parent', '../x.md'],
    ['inner parent', 'a/../b.md'],
    ['NUL', 'a\0.md'],
    ['not markdown', 'a.txt'],
    ['env', '.env'],
    ['too long', `${'a'.repeat(510)}.md`],
  ])('rejects %s', (_label, p) => {
    expect(ContextPath.safeParse(p).success).toBe(false);
  });

  it('accepts exactly 512 characters', () => {
    expect(ContextPath.safeParse(`${'a'.repeat(509)}.md`).success).toBe(true);
  });
});

describe('ContextAttachmentsInput (AC-33)', () => {
  it('rejects more than 50 paths', () => {
    const paths = Array.from({ length: 51 }, (_, i) => `d/${i}.md`);
    expect(ContextAttachmentsInput.safeParse({ paths }).success).toBe(false);
    expect(ContextAttachmentsInput.safeParse({ paths: paths.slice(0, 50) }).success).toBe(true);
  });

  it('rejects duplicates', () => {
    expect(ContextAttachmentsInput.safeParse({ paths: ['a.md', 'a.md'] }).success).toBe(false);
  });
});
