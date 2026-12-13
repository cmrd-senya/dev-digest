import { describe, it, expect } from 'vitest';
import { RepoIntelService, capCallersPerSymbol } from '../src/modules/repo-intel/service.js';
import { MAX_CALLERS_PER_SYMBOL } from '../src/modules/repo-intel/constants.js';
import type { BlastCallerRow, IndexState } from '../src/modules/repo-intel/types.js';
import type { FactSite } from '../src/adapters/codeindex/extract.js';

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

type Sym = { path: string; name: string; kind: string; line: number; endLine: number };
type Ref = { fromPath: string; toSymbol: string; declFile: string | null; line: number };
type Facts = { filePath: string; endpoints: string[]; crons: string[]; sites?: FactSite[] };

const HELPER: Sym = { path: 'src/lib.ts', name: 'helper', kind: 'function', line: 1, endLine: 5 };

function service(opts: {
  flag: boolean;
  indexState?: IndexState | null;
  callers?: { fromPath: string; toSymbol: string; declFile: string | null; line: number; rank: number }[];
  edges?: { fromFile: string; toFile: string }[];
  facts?: Facts[];
  symbols?: Sym[];
  /** Every reference in the index; the walk reads these. Defaults to `callers`. */
  refs?: Ref[];
}): RepoIntelService {
  const symbols = opts.symbols ?? [HELPER];
  const refs = opts.refs ?? opts.callers ?? [];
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
      symbols.filter((s) => files.includes(s.path)).map((s) => ({ ...s, exported: true, signature: null })),
    getResolvedCallers: async (_repo: string, declFiles: string[], names: string[]) =>
      (opts.callers ?? []).filter((c) => c.declFile && declFiles.includes(c.declFile) && names.includes(c.toSymbol)),
    getImportersOf: async (_repo: string, files: string[]) =>
      (opts.edges ?? []).filter((e) => files.includes(e.toFile)),
    getFileFacts: async (_repo: string, files: string[]) =>
      (opts.facts ?? []).filter((f) => files.includes(f.filePath)).map((f) => ({ sites: [], ...f })),
    getReferencesFrom: async (_repo: string, fromPaths: string[], names: string[]) =>
      refs.filter((r) => fromPaths.includes(r.fromPath) && names.includes(r.toSymbol)),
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

const site = (value: string, line: number, endLine: number): FactSite => ({ kind: 'endpoint', value, line, endLine });

// A service whose `runReview` calls the changed helper; a routes plugin that
// builds the service at setup and calls `runReview` from one handler only; an
// app that builds the service at boot next to its health routes.
const ROUTES_FACTS: Facts = {
  filePath: 'src/routes.ts',
  endpoints: ['POST /review', 'GET /reviews'],
  crons: [],
  sites: [site('POST /review', 12, 20), site('GET /reviews', 22, 30)],
};
const APP_FACTS: Facts = { filePath: 'src/app.ts', endpoints: ['GET /health'], crons: [], sites: [site('GET /health', 30, 32)] };
const SYMBOLS: Sym[] = [
  HELPER,
  { path: 'src/service.ts', name: 'Svc', kind: 'class', line: 1, endLine: 40 },
  { path: 'src/service.ts', name: 'runReview', kind: 'method', line: 10, endLine: 20 },
  { path: 'src/service.ts', name: 'list', kind: 'method', line: 22, endLine: 30 },
  { path: 'src/routes.ts', name: 'routes', kind: 'function', line: 1, endLine: 60 },
  { path: 'src/app.ts', name: 'buildApp', kind: 'function', line: 1, endLine: 50 },
];
const EDGES = [
  { fromFile: 'src/service.ts', toFile: 'src/lib.ts' },
  { fromFile: 'src/routes.ts', toFile: 'src/service.ts' },
  { fromFile: 'src/app.ts', toFile: 'src/service.ts' },
  { fromFile: 'test/service.test.ts', toFile: 'src/service.ts' },
];
const REFS: Ref[] = [
  { fromPath: 'src/service.ts', toSymbol: 'helper', declFile: 'src/lib.ts', line: 12 },
  { fromPath: 'src/routes.ts', toSymbol: 'Svc', declFile: 'src/service.ts', line: 8 }, // plugin setup
  { fromPath: 'src/routes.ts', toSymbol: 'runReview', declFile: null, line: 15 }, // POST /review handler
  { fromPath: 'src/routes.ts', toSymbol: 'list', declFile: null, line: 25 }, // GET /reviews handler
  { fromPath: 'src/app.ts', toSymbol: 'Svc', declFile: 'src/service.ts', line: 5 }, // boot, outside handlers
  { fromPath: 'test/service.test.ts', toSymbol: 'runReview', declFile: null, line: 3 },
];

describe('getBlastRadius endpoint attribution (spec R6.4, R6.5)', () => {
  it('follows calls into the handler that reaches the change, not every route of the files on the way', async () => {
    const svc = service({
      flag: true,
      indexState: state('full'),
      callers: [{ fromPath: 'src/service.ts', toSymbol: 'helper', declFile: 'src/lib.ts', line: 12, rank: 0.4 }],
      edges: EDGES,
      facts: [ROUTES_FACTS, APP_FACTS],
      symbols: SYMBOLS,
      refs: REFS,
    });
    const blast = await svc.getBlastRadius('r1', ['src/lib.ts']);
    expect(blast.factsBySymbol).toEqual({ helper: { endpoints: ['POST /review'], crons: [] } });
    expect(blast.impactedEndpoints).toEqual(['POST /review']);
  });

  it('walks through a same-file caller when the changed method is private', async () => {
    const svc = service({
      flag: true,
      indexState: state('full'),
      edges: [
        { fromFile: 'src/service.ts', toFile: 'src/exec.ts' },
        { fromFile: 'src/routes.ts', toFile: 'src/service.ts' },
      ],
      facts: [ROUTES_FACTS],
      symbols: [
        { path: 'src/exec.ts', name: 'Exec', kind: 'class', line: 1, endLine: 100 },
        { path: 'src/exec.ts', name: 'executeRuns', kind: 'method', line: 5, endLine: 30 },
        { path: 'src/exec.ts', name: 'runOne', kind: 'method', line: 40, endLine: 90 },
        ...SYMBOLS.filter((s) => s.path !== 'src/lib.ts'),
      ],
      refs: [
        { fromPath: 'src/exec.ts', toSymbol: 'runOne', declFile: null, line: 20 },
        { fromPath: 'src/service.ts', toSymbol: 'executeRuns', declFile: 'src/exec.ts', line: 12 },
        ...REFS,
      ],
    });
    const blast = await svc.getBlastRadius('r1', ['src/exec.ts'], {
      'src/exec.ts': '@@ -59,3 +59,4 @@\n a\n+b\n c\n d',
    });
    expect(blast.changedSymbols.map((s) => s.name)).toEqual(['runOne']);
    expect(blast.factsBySymbol).toEqual({ runOne: { endpoints: ['POST /review'], crons: [] } });
  });

  it('attributes a route whose handler the diff edits to the changed symbol, with no callers', async () => {
    const svc = service({
      flag: true,
      indexState: state('full'),
      facts: [ROUTES_FACTS],
      symbols: SYMBOLS,
    });
    const blast = await svc.getBlastRadius('r1', ['src/routes.ts'], {
      'src/routes.ts': '@@ -14,2 +14,3 @@\n a\n+b\n c',
    });
    expect(blast.callers).toEqual([]);
    expect(blast.factsBySymbol).toEqual({ routes: { endpoints: ['POST /review'], crons: [] } });
  });

  it('reads a file_facts row written before sites as one site spanning the file', async () => {
    const svc = service({
      flag: true,
      indexState: state('full'),
      callers: [{ fromPath: 'src/service.ts', toSymbol: 'helper', declFile: 'src/lib.ts', line: 12, rank: 0.4 }],
      edges: EDGES,
      facts: [{ filePath: 'src/routes.ts', endpoints: ['POST /review', 'GET /reviews'], crons: [] }],
      symbols: SYMBOLS,
      refs: REFS,
    });
    const blast = await svc.getBlastRadius('r1', ['src/lib.ts']);
    expect(blast.factsBySymbol?.helper?.endpoints.sort()).toEqual(['GET /reviews', 'POST /review']);
  });
});

describe('getBlastRadius changed symbols from the diff (spec R6.1, R6.2)', () => {
  const LIB: Sym[] = [HELPER, { path: 'src/lib.ts', name: 'other', kind: 'function', line: 7, endLine: 12 }];

  it('lists only symbols the hunks touch, plus declarations the PR adds', async () => {
    const svc = service({ flag: true, indexState: state('full'), symbols: LIB });
    const blast = await svc.getBlastRadius('r1', ['src/lib.ts'], {
      'src/lib.ts': '@@ -3,1 +3,1 @@\n-  return 1;\n+  return 2;\n@@ -12,0 +13,3 @@\n+\n+export function fresh() {\n+}',
    });
    expect(blast.changedSymbols).toEqual([
      { file: 'src/lib.ts', name: 'helper', kind: 'function' },
      { file: 'src/lib.ts', name: 'fresh', kind: 'function' },
    ]);
  });

  it('does not list helpers a PR adds to test files', async () => {
    const svc = service({ flag: true, indexState: state('full'), symbols: LIB });
    const blast = await svc.getBlastRadius('r1', ['test/lib.test.ts'], {
      'test/lib.test.ts': '@@ -0,0 +1,1 @@\n+function renderRow() {}',
    });
    expect(blast.changedSymbols).toEqual([]);
  });

  it('counts the whole file when it has no patch', async () => {
    const svc = service({ flag: true, indexState: state('full'), symbols: LIB });
    const blast = await svc.getBlastRadius('r1', ['src/lib.ts'], { 'src/lib.ts': null });
    expect(blast.changedSymbols.map((s) => s.name)).toEqual(['helper', 'other']);
  });

  it('does not count callers of a same-named, untouched symbol in another changed file', async () => {
    const svc = service({
      flag: true,
      indexState: state('full'),
      symbols: [...LIB, { path: 'src/b.ts', name: 'other', kind: 'function', line: 1, endLine: 4 }],
      callers: [{ fromPath: 'src/use.ts', toSymbol: 'other', declFile: 'src/b.ts', line: 3, rank: 0.4 }],
    });
    const blast = await svc.getBlastRadius('r1', ['src/lib.ts', 'src/b.ts'], {
      'src/lib.ts': '@@ -8,1 +8,1 @@\n-x\n+y',
      'src/b.ts': '@@ -9,0 +10,1 @@\n+// trailing comment',
    });
    expect(blast.changedSymbols.map((s) => `${s.file}:${s.name}`)).toEqual(['src/lib.ts:other']);
    expect(blast.callers).toEqual([]);
  });
});

describe('getBlastRadius container symbols (spec R6.9)', () => {
  const EXEC: Sym[] = [
    { path: 'src/exec.ts', name: 'Exec', kind: 'class', line: 3, endLine: 100 },
    { path: 'src/exec.ts', name: 'runOne', kind: 'method', line: 40, endLine: 90 },
  ];
  const callers = [{ fromPath: 'src/service.ts', toSymbol: 'Exec', declFile: 'src/exec.ts', line: 36, rank: 0.4 }];

  it('lists the method, not the class around it, when every change is inside the method', async () => {
    const svc = service({ flag: true, indexState: state('full'), symbols: EXEC, callers });
    const blast = await svc.getBlastRadius('r1', ['src/exec.ts'], {
      'src/exec.ts': '@@ -1,1 +1,1 @@\n-import { a } from "./a";\n+import { a, b } from "./a";\n@@ -50,1 +50,2 @@\n x\n+y',
    });
    expect(blast.changedSymbols.map((s) => s.name)).toEqual(['runOne']);
    expect(blast.callers).toEqual([]);
  });

  it('keeps the class when the diff also changes it outside its members', async () => {
    const svc = service({ flag: true, indexState: state('full'), symbols: EXEC, callers });
    const blast = await svc.getBlastRadius('r1', ['src/exec.ts'], {
      'src/exec.ts': '@@ -5,1 +5,1 @@\n-  private a = 1;\n+  private a = 2;\n@@ -50,1 +50,2 @@\n x\n+y',
    });
    expect(blast.changedSymbols.map((s) => s.name).sort()).toEqual(['Exec', 'runOne']);
    expect(blast.callers.map((c) => c.viaSymbol)).toEqual(['Exec']);
  });

  it('keeps the class when the change sits between its members', async () => {
    const svc = service({ flag: true, indexState: state('full'), symbols: EXEC });
    const blast = await svc.getBlastRadius('r1', ['src/exec.ts'], {
      'src/exec.ts': '@@ -95,0 +96,3 @@\n+  added() {\n+    return 1;\n+  }',
    });
    expect(blast.changedSymbols.map((s) => s.name)).toEqual(['Exec']);
  });
});
