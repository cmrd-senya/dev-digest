import { describe, it, expect } from 'vitest';
import {
  latestReviewIdsByPr,
  summarizeFindings,
  PREVIEW_LIMIT_PER_SEVERITY,
  RATIONALE_MAX,
  type FindingRow,
} from '../src/modules/pulls/findings.js';

function f(id: string, reviewId: string, severity: string, confidence = 0.8, rationale = 'why'): FindingRow {
  return {
    id,
    reviewId,
    severity,
    title: id,
    category: 'bug',
    file: 'src/a.ts',
    startLine: 1,
    endLine: 2,
    confidence,
    rationale,
    agentName: 'General Reviewer',
  };
}

describe('latestReviewIdsByPr', () => {
  it('keeps the newest review per (PR, agent); agentless reviews count as one agent', () => {
    const byPr = latestReviewIdsByPr([
      { id: 'a-new', prId: 'p1', agentId: 'A' },
      { id: 'b', prId: 'p1', agentId: 'B' },
      { id: 'a-old', prId: 'p1', agentId: 'A' },
      { id: 'none-new', prId: 'p1', agentId: null },
      { id: 'none-old', prId: 'p1', agentId: null },
      { id: 'a-p2', prId: 'p2', agentId: 'A' },
    ]);
    expect(byPr.get('p1')).toEqual(['a-new', 'b', 'none-new']);
    expect(byPr.get('p2')).toEqual(['a-p2']);
  });
});

describe('summarizeFindings', () => {
  it('sums per severity over the given reviews only', () => {
    const s = summarizeFindings(
      ['r1', 'r2'],
      [
        f('c1', 'r1', 'CRITICAL'),
        f('w1', 'r1', 'WARNING'),
        f('w2', 'r2', 'WARNING'),
        f('s1', 'r2', 'SUGGESTION'),
        f('old', 'r0', 'CRITICAL'),
        f('weird', 'r1', 'INFO'),
      ],
    );
    expect([s.CRITICAL, s.WARNING, s.SUGGESTION, s.runs]).toEqual([1, 2, 1, 2]);
    expect(s.preview.map((p) => p.id)).toEqual(['c1', 'w1', 'w2', 's1']);
  });

  it('counts a run with no findings in runs and returns zeros', () => {
    const s = summarizeFindings(['r1'], []);
    expect(s).toEqual({ CRITICAL: 0, WARNING: 0, SUGGESTION: 0, runs: 1, preview: [] });
  });

  it('orders the preview by severity, then confidence descending', () => {
    const s = summarizeFindings(
      ['r1'],
      [f('s', 'r1', 'SUGGESTION', 0.99), f('w-lo', 'r1', 'WARNING', 0.5), f('w-hi', 'r1', 'WARNING', 0.9)],
    );
    expect(s.preview.map((p) => p.id)).toEqual(['w-hi', 'w-lo', 's']);
  });

  it('caps the preview per severity but never the counts, and truncates long rationale', () => {
    const n = PREVIEW_LIMIT_PER_SEVERITY + 5;
    const many = [
      ...Array.from({ length: n }, (_, i) => f(`c${i}`, 'r1', 'CRITICAL', 0.8, 'x'.repeat(RATIONALE_MAX + 50))),
      ...Array.from({ length: n }, (_, i) => f(`w${i}`, 'r1', 'WARNING')),
      f('s0', 'r1', 'SUGGESTION'),
    ];
    const s = summarizeFindings(['r1'], many);
    expect([s.CRITICAL, s.WARNING, s.SUGGESTION]).toEqual([n, n, 1]);
    const per = (sev: string) => s.preview.filter((p) => p.severity === sev).length;
    // Many criticals do not crowd the other levels out of the preview.
    expect([per('CRITICAL'), per('WARNING'), per('SUGGESTION')]).toEqual([
      PREVIEW_LIMIT_PER_SEVERITY,
      PREVIEW_LIMIT_PER_SEVERITY,
      1,
    ]);
    expect(s.preview[0]!.rationale).toHaveLength(RATIONALE_MAX);
    expect(s.preview[0]!.rationale.endsWith('…')).toBe(true);
  });
});
