import { describe, it, expect } from 'vitest';
import { changesCoveredBy, parsePatch, touchesRange } from '../src/modules/repo-intel/diff.js';

/** Unified diff → base-side changes for blast radius (spec R6.1, R6.2). Pure. */

describe('parsePatch', () => {
  it('maps removed lines and insertion points to old-side line numbers', () => {
    const patch = ['@@ -10,4 +10,4 @@', ' a', '-b', '+B', ' c', '@@ -30,0 +31,2 @@', '+x', '+y'].join('\n');
    const p = parsePatch(patch);
    expect(p.removed).toEqual([11]);
    expect(p.insertions).toEqual([12, 31, 31]);
  });

  it('lists top-level declarations on added lines, not nested ones', () => {
    const patch = [
      '@@ -0,0 +1,9 @@',
      '+export function runCostUsd(run: PricedRun) {',
      '+  const inner = () => 1;',
      '+}',
      '+export interface PricedRun {',
      '+export type CostEstimator = (m: string) => number;',
      '+export const PrMeta = z.object({',
      '+const local = async (x) => x;',
      '+class Plain {}',
      '+// export function commented() {}',
    ].join('\n');
    expect(parsePatch(patch, 'src/cost.ts').addedDecls).toEqual([
      { name: 'runCostUsd', kind: 'function' },
      { name: 'PricedRun', kind: 'interface' },
      { name: 'CostEstimator', kind: 'type' },
      { name: 'PrMeta', kind: 'const' },
      { name: 'local', kind: 'function' },
      { name: 'Plain', kind: 'class' },
    ]);
  });

  it('lists no declarations for files the indexer does not parse', () => {
    expect(parsePatch('@@ -0,0 +1,1 @@\n+export function x() {}', 'README.md').addedDecls).toEqual([]);
  });

  it('ignores the "no newline" marker and text before the first hunk', () => {
    const p = parsePatch('garbage\n@@ -1,1 +1,1 @@\n-a\n\\ No newline at end of file\n+b');
    expect(p).toMatchObject({ removed: [1], insertions: [2] });
  });
});

describe('touchesRange', () => {
  const changes = (removed: number[], insertions: number[]) => ({ removed, insertions, addedDecls: [] });

  it('counts a removed line inside the range', () => {
    expect(touchesRange(changes([5], []), 1, 5)).toBe(true);
    expect(touchesRange(changes([6], []), 1, 5)).toBe(false);
  });

  it('counts lines added inside the body, not right before or right after it', () => {
    expect(touchesRange(changes([], [2]), 1, 5)).toBe(true); // after the first line
    expect(touchesRange(changes([], [5]), 1, 5)).toBe(true); // before the closing line
    expect(touchesRange(changes([], [1]), 1, 5)).toBe(false); // before the declaration
    expect(touchesRange(changes([], [6]), 1, 5)).toBe(false); // after its last line
  });
});

describe('changesCoveredBy (spec R6.9)', () => {
  const changes = (removed: number[], insertions: number[]) => ({ removed, insertions, addedDecls: [] });
  const cls = { start: 1, end: 100 };
  const method = { start: 40, end: 90 };

  it('is true when every change inside the outer range is inside an inner one', () => {
    expect(changesCoveredBy(changes([50], [60]), cls, [method])).toBe(true);
  });

  it('ignores changes outside the outer range', () => {
    expect(changesCoveredBy(changes([50, 200], [0]), cls, [method])).toBe(true);
  });

  it('is false when a change lies between the inner ranges', () => {
    expect(changesCoveredBy(changes([5], []), cls, [method])).toBe(false);
    expect(changesCoveredBy(changes([], [95]), cls, [method])).toBe(false);
  });

  it('is false with no inner ranges', () => {
    expect(changesCoveredBy(changes([50], []), cls, [])).toBe(false);
  });
});
