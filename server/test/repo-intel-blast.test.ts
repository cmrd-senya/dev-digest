import { describe, it, expect } from 'vitest';
import { RepoIntelService, capCallersPerSymbol } from '../src/modules/repo-intel/service.js';
import { MAX_CALLERS_PER_SYMBOL } from '../src/modules/repo-intel/constants.js';
import type { BlastCallerRow, IndexState } from '../src/modules/repo-intel/types.js';

/**
 * repo-intel `getBlastRadius` facade fixes (docs/features/blast-radius/spec.md R3):
 * per-symbol caller cap, same-file references dropped, honest degraded reasons.
 * No Postgres: the repository is patched.
 */

const state = (status: IndexState['status'], reason?: string): IndexState => ({
  repoId: 'r1',
  status,
  filesIndexed: 10,
  filesSkipped: 0,
  durationMs: 1,
  reason,
  lastIndexedSha: 'abc',
  indexerVersion: 2,
  updatedAt: new Date(0),
});

function service(opts: {
  flag: boolean;
  indexState?: IndexState | null;
  callers?: { fromPath: string; toSymbol: string; declFile: string | null; line: number; rank: number }[];
  edges?: { fromFile: string; toFile: string }[];
  facts?: { filePath: string; endpoints: string[]; crons: string[] }[];
}): RepoIntelService {
  const container = {
    config: { repoIntelEnabled: opts.flag },
    db: {} as never,
    codeIndex: { symbols: async () => [], references: async () => [] } as never,
  } as never;
  const svc = new RepoIntelService(container);
  (svc as unknown as { repo: Record<string, unknown> }).repo = {
    getRepoBasics: async () => null,
    tryGetIndexState: async () => opts.indexState ?? null,
    getSymbolRows: async (_repo: string, files: string[]) =>
      files.includes('src/lib.ts')
        ? [{ path: 'src/lib.ts', name: 'helper', kind: 'function', startLine: 1, endLine: 5 }]
        : [],
    getResolvedCallers: async () => opts.callers ?? [],
    getImportersOf: async (_repo: string, files: string[]) =>
      (opts.edges ?? []).filter((e) => files.includes(e.toFile)),
    getFileFacts: async (_repo: string, files: string[]) =>
      (opts.facts ?? []).filter((f) => files.includes(f.filePath)),
  };
  return svc;
}

describe('capCallersPerSymbol', () => {
  it('caps each symbol separately, keeping input order', () => {
    const rows: BlastCallerRow[] = [];
    for (let i = 0; i < MAX_CALLERS_PER_SYMBOL + 5; i += 1) {
      rows.push({ file: `a${i}.ts`, symbol: 'x', viaSymbol: 'hot', line: 1, rank: 1 });
    }
    rows.push({ file: 'b.ts', symbol: 'y', viaSymbol: 'cold', line: 2, rank: 0 });
    const capped = capCallersPerSymbol(rows);
    expect(capped.filter((r) => r.viaSymbol === 'hot')).toHaveLength(MAX_CALLERS_PER_SYMBOL);
    expect(capped.filter((r) => r.viaSymbol === 'cold')).toHaveLength(1);
    expect(capped[0]!.file).toBe('a0.ts');
  });
});

describe('getBlastRadius degraded reasons', () => {
  it('flag off → flag_off', async () => {
    const blast = await service({ flag: false }).getBlastRadius('r1', ['src/lib.ts']);
    expect(blast).toMatchObject({ degraded: true, reason: 'flag_off' });
  });

  it('failed index → index_failed', async () => {
    const blast = await service({ flag: true, indexState: state('failed') }).getBlastRadius('r1', ['src/lib.ts']);
    expect(blast).toMatchObject({ degraded: true, reason: 'index_failed' });
  });

  it('repo too large → repo_too_large', async () => {
    const svc = service({ flag: true, indexState: state('degraded', 'repo_too_large') });
    expect(await svc.getBlastRadius('r1', ['src/lib.ts'])).toMatchObject({ reason: 'repo_too_large' });
  });

  it('no index row → no_data', async () => {
    const blast = await service({ flag: true, indexState: null }).getBlastRadius('r1', ['src/lib.ts']);
    expect(blast).toMatchObject({ degraded: true, reason: 'no_data' });
  });

  it('partial index → data plus index_partial', async () => {
    const svc = service({
      flag: true,
      indexState: state('partial'),
      callers: [{ fromPath: 'src/use.ts', toSymbol: 'helper', declFile: 'src/lib.ts', line: 3, rank: 0.4 }],
    });
    const blast = await svc.getBlastRadius('r1', ['src/lib.ts']);
    expect(blast.callers).toHaveLength(1);
    expect(blast).toMatchObject({ degraded: true, reason: 'index_partial' });
  });

  it('full index → not degraded, and a symbol is not its own caller', async () => {
    const svc = service({
      flag: true,
      indexState: state('full'),
      callers: [
        { fromPath: 'src/use.ts', toSymbol: 'helper', declFile: 'src/lib.ts', line: 3, rank: 0.4 },
        { fromPath: 'src/lib.ts', toSymbol: 'helper', declFile: 'src/lib.ts', line: 9, rank: 0.9 },
      ],
    });
    const blast = await svc.getBlastRadius('r1', ['src/lib.ts']);
    expect(blast.degraded).toBe(false);
    expect(blast.callers.map((c) => c.file)).toEqual(['src/use.ts']);
  });
});

describe('getBlastRadius endpoint attribution', () => {
  it('reaches endpoints through importers of the caller file, up to BFS_DEPTH hops, skipping tests', async () => {
    const svc = service({
      flag: true,
      indexState: state('full'),
      callers: [{ fromPath: 'src/findings.ts', toSymbol: 'helper', declFile: 'src/lib.ts', line: 3, rank: 0.4 }],
      edges: [
        { fromFile: 'src/service.ts', toFile: 'src/findings.ts' }, // hop 1
        { fromFile: 'src/routes.ts', toFile: 'src/service.ts' }, // hop 2
        { fromFile: 'src/app.ts', toFile: 'src/routes.ts' }, // hop 3: beyond BFS_DEPTH
        { fromFile: 'test/service.it.test.ts', toFile: 'src/service.ts' }, // test: ignored
      ],
      facts: [
        { filePath: 'src/routes.ts', endpoints: ['GET /pulls/:id'], crons: [] },
        { filePath: 'src/app.ts', endpoints: ['GET /health'], crons: [] },
        { filePath: 'test/service.it.test.ts', endpoints: ['GET /pulls/${id}'], crons: [] },
      ],
    });
    const blast = await svc.getBlastRadius('r1', ['src/lib.ts']);
    expect(blast.factsByFile).toEqual({ 'src/findings.ts': { endpoints: ['GET /pulls/:id'], crons: [] } });
    expect(blast.impactedEndpoints).toEqual(['GET /pulls/:id']);
  });
});
