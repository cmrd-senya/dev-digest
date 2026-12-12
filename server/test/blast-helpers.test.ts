import { describe, it, expect } from 'vitest';
import { BlastRadiusReport } from '@devdigest/shared';
import { emptyBlastReport, mapBlastResult, summarize, type BlastFacadeResult } from '../src/modules/blast/helpers.js';

/** Blast Radius mapping, spec R2 (docs/features/blast-radius/spec.md). */

const caller = (viaSymbol: string, file: string, line: number, rank = 0.5, symbol = 'fn') => ({
  viaSymbol,
  file,
  line,
  rank,
  symbol,
});

const BASE: BlastFacadeResult = {
  changedSymbols: [
    { name: 'rateLimit', file: 'src/middleware/ratelimit.ts', kind: 'function' },
    { name: 'bucketKey', file: 'src/middleware/ratelimit.ts', kind: 'function' },
    { name: 'unused', file: 'src/middleware/ratelimit.ts', kind: 'const' },
  ],
  callers: [
    caller('rateLimit', 'src/api/public/index.ts', 23, 0.9, 'publicRouter'),
    caller('rateLimit', 'src/api/public/webhooks.ts', 45, 0.7, 'webhookHandler'),
    caller('bucketKey', 'src/jobs/reset-buckets.ts', 8, 0.2, 'resetBuckets'),
  ],
  impactedEndpoints: ['GET /api/public/items', 'POST /api/public/webhooks'],
  factsBySymbol: {
    rateLimit: { endpoints: ['GET /api/public/items', 'POST /api/public/webhooks'], crons: [] },
    bucketKey: { endpoints: [], crons: ['reset-rate-buckets'] },
  },
  degraded: false,
};

describe('mapBlastResult', () => {
  it('groups the flat caller list under each changed symbol', () => {
    const report = mapBlastResult(BASE, 'abc123', 2);
    expect(report.downstream.map((d) => d.symbol)).toEqual(['rateLimit', 'bucketKey']);
    expect(report.downstream[0]!.callers).toEqual([
      { name: 'publicRouter', file: 'src/api/public/index.ts', line: 23 },
      { name: 'webhookHandler', file: 'src/api/public/webhooks.ts', line: 45 },
    ]);
    expect(report.downstream[1]!.callers).toEqual([
      { name: 'resetBuckets', file: 'src/jobs/reset-buckets.ts', line: 8 },
    ]);
  });

  it('attributes endpoints and crons as the facade found them per symbol', () => {
    const [rate, bucket] = mapBlastResult(BASE, null, 2).downstream;
    expect(rate!.endpoints_affected).toEqual(['GET /api/public/items', 'POST /api/public/webhooks']);
    expect(rate!.crons_affected).toEqual([]);
    expect(bucket!.endpoints_affected).toEqual([]);
    expect(bucket!.crons_affected).toEqual(['reset-rate-buckets']);
  });

  it('keeps a symbol with endpoints but no callers (a changed route handler)', () => {
    const report = mapBlastResult(
      {
        changedSymbols: [{ name: 'pullsRoutes', file: 'src/modules/pulls/routes.ts', kind: 'function' }],
        callers: [],
        impactedEndpoints: ['GET /repos/:id/pulls'],
        factsBySymbol: { pullsRoutes: { endpoints: ['GET /repos/:id/pulls'], crons: [] } },
      },
      null,
      1,
    );
    expect(report.downstream).toEqual([
      { symbol: 'pullsRoutes', callers: [], endpoints_affected: ['GET /repos/:id/pulls'], crons_affected: [] },
    ]);
    expect(report.stats).toEqual({ symbols: 1, callers: 0, endpoints: 1, crons: 0 });
  });

  it('computes stats and a plain summary from the mapped data', () => {
    const report = mapBlastResult(BASE, 'abc123', 2);
    expect(report.stats).toEqual({ symbols: 3, callers: 3, endpoints: 2, crons: 1 });
    expect(report.summary).toBe('3 changed symbols · 3 callers · 2 endpoints · 1 cron');
    expect(report.source_ref).toBe('abc123');
    expect(report.degraded).toBe(false);
    expect(report.reason).toBeNull();
  });

  it('does not list a symbol as its own caller (declaring file is dropped)', () => {
    const report = mapBlastResult(
      { ...BASE, callers: [...BASE.callers, caller('rateLimit', 'src/middleware/ratelimit.ts', 60)] },
      null,
    );
    const files = report.downstream[0]!.callers.map((c) => c.file);
    expect(files).not.toContain('src/middleware/ratelimit.ts');
  });

  it('keeps a caller in another changed file that declares the same name', () => {
    const report = mapBlastResult(
      {
        ...BASE,
        changedSymbols: [...BASE.changedSymbols, { name: 'rateLimit', file: 'src/other.ts', kind: 'function' }],
        callers: [caller('rateLimit', 'src/other.ts', 5)],
      },
      null,
      2,
    );
    expect(report.downstream[0]!.callers.map((c) => c.file)).toEqual(['src/other.ts']);
  });

  it('collapses duplicate file:line rows within a symbol', () => {
    const dup = caller('rateLimit', 'src/api/public/index.ts', 23, 0.9, 'other');
    const report = mapBlastResult({ ...BASE, callers: [...BASE.callers, dup] }, null, 2);
    expect(report.downstream[0]!.callers).toHaveLength(2);
  });

  it('sorts symbols by their highest caller rank, then caller count', () => {
    const report = mapBlastResult(
      {
        ...BASE,
        callers: [
          caller('bucketKey', 'a.ts', 1, 0.1),
          caller('bucketKey', 'b.ts', 1, 0.1),
          caller('rateLimit', 'c.ts', 1, 0.95),
        ],
      },
      null,
    );
    expect(report.downstream.map((d) => d.symbol)).toEqual(['rateLimit', 'bucketKey']);
  });

  it('keeps fallback endpoints that cannot be attributed (no factsBySymbol)', () => {
    const { factsBySymbol: _drop, ...rest } = BASE;
    const report = mapBlastResult({ ...rest, degraded: true, reason: 'no_data' }, null, 2);
    expect(report.downstream.every((d) => d.endpoints_affected.length === 0)).toBe(true);
    expect(report.impacted_endpoints).toEqual(['GET /api/public/items', 'POST /api/public/webhooks']);
    expect(report.stats.endpoints).toBe(2);
  });

  it('passes degraded and reason through', () => {
    const report = mapBlastResult({ ...BASE, degraded: true, reason: 'index_partial' }, null, 2);
    expect(report.degraded).toBe(true);
    expect(report.reason).toBe('index_partial');
    expect(report.summary).toMatch(/\(index partial\)$/);
  });

  it('returns no downstream when nothing calls the changed symbols', () => {
    const report = mapBlastResult({ ...BASE, callers: [], impactedEndpoints: [], factsBySymbol: {} }, null, 2);
    expect(report.downstream).toEqual([]);
    expect(report.stats).toEqual({ symbols: 3, callers: 0, endpoints: 0, crons: 0 });
  });

  it('always satisfies the BlastRadiusReport contract', () => {
    expect(() => BlastRadiusReport.parse(mapBlastResult(BASE, 'abc', 2))).not.toThrow();
    expect(() => BlastRadiusReport.parse(emptyBlastReport(null))).not.toThrow();
  });
});

describe('summarize', () => {
  it('uses singular forms for one', () => {
    expect(summarize({ symbols: 1, callers: 1, endpoints: 1, crons: 1 }, null)).toBe(
      '1 changed symbol · 1 caller · 1 endpoint · 1 cron',
    );
  });
});

describe('emptyBlastReport', () => {
  it('says there are no changed files', () => {
    expect(emptyBlastReport('main').summary).toBe('No changed files.');
  });
});
