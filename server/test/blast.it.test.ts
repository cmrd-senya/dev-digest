import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockEmbedder, MockLLMProvider } from '../src/adapters/mocks.js';
import type { RepoIntel, BlastResult } from '../src/modules/repo-intel/types.js';
import { BlastRadiusReport } from '@devdigest/shared';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const RESULT: BlastResult = {
  changedSymbols: [{ name: 'rateLimit', file: 'src/middleware/ratelimit.ts', kind: 'function' }],
  callers: [
    { file: 'src/api/public/index.ts', symbol: 'publicRouter', viaSymbol: 'rateLimit', line: 23, rank: 0.9 },
    { file: 'src/server.ts', symbol: 'app', viaSymbol: 'rateLimit', line: 88, rank: 0.5 },
  ],
  impactedEndpoints: ['GET /api/public/items'],
  factsBySymbol: { rateLimit: { endpoints: ['GET /api/public/items'], crons: [] } },
  degraded: false,
};

/** Blast Radius route (docs/features/blast-radius/spec.md R1). */
d('GET /pulls/:id/blast (Testcontainers pg)', () => {
  let pg: PgFixture;
  let prId: string;
  const calls: { repoId: string; files: string[]; patches: Record<string, string | null> }[] = [];

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [pr] = await pg.handle.db.select().from(t.pullRequests).where(eq(t.pullRequests.number, 482));
    prId = pr!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  function appWith(result: BlastResult, llm = new MockLLMProvider('openai')) {
    const repoIntel = {
      getBlastRadius: async (repoId: string, files: string[], patches: Record<string, string | null>) => {
        calls.push({ repoId, files, patches });
        return result;
      },
      getIndexState: async () => ({ lastIndexedSha: 'deadbeef' }),
    } as unknown as RepoIntel;
    return buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: { embedder: new MockEmbedder(), repoIntel, llm: { openai: llm } },
    });
  }

  it('maps the facade result into the contract with one facade call and no model call', async () => {
    calls.length = 0;
    const llm = new MockLLMProvider('openai');
    const app = await appWith(RESULT, llm);
    const res = await app.inject({ method: 'GET', url: `/pulls/${prId}/blast` });
    expect(res.statusCode).toBe(200);
    const body = BlastRadiusReport.parse(res.json());

    expect(calls).toHaveLength(1);
    const files = await pg.handle.db.select().from(t.prFiles).where(eq(t.prFiles.prId, prId));
    expect(calls[0]!.files.sort()).toEqual([...new Set(files.map((f) => f.path))].sort());
    // Each file's diff goes along, so changed symbols can be scoped to hunks (R6.1).
    for (const f of files) expect(calls[0]!.patches[f.path]).toBe(f.patch ?? null);
    expect(llm.calls).toHaveLength(0);

    expect(body.downstream).toEqual([
      {
        symbol: 'rateLimit',
        callers: [
          { name: 'publicRouter', file: 'src/api/public/index.ts', line: 23 },
          { name: 'app', file: 'src/server.ts', line: 88 },
        ],
        endpoints_affected: ['GET /api/public/items'],
        crons_affected: [],
      },
    ]);
    expect(body.stats).toEqual({ symbols: 1, callers: 2, endpoints: 1, crons: 0 });
    expect(body.source_ref).toBe('deadbeef');
    expect(body.degraded).toBe(false);
    await app.close();
  });

  it('passes degraded and reason through to the response', async () => {
    const app = await appWith({ ...RESULT, degraded: true, reason: 'index_partial' });
    const body = (await app.inject({ method: 'GET', url: `/pulls/${prId}/blast` })).json<BlastRadiusReport>();
    expect(body.degraded).toBe(true);
    expect(body.reason).toBe('index_partial');
    await app.close();
  });

  it('returns an empty report without calling the facade when the PR has no files', async () => {
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    const [pr] = await pg.handle.db.select().from(t.pullRequests).where(eq(t.pullRequests.id, prId));
    const [empty] = await pg.handle.db
      .insert(t.pullRequests)
      .values({ workspaceId: ws!.id, repoId: pr!.repoId, number: 9001, title: 'empty', author: 'a', branch: 'b', base: 'main', headSha: 'x' })
      .returning();
    calls.length = 0;
    const app = await appWith(RESULT);
    const body = (await app.inject({ method: 'GET', url: `/pulls/${empty!.id}/blast` })).json<BlastRadiusReport>();
    expect(calls).toHaveLength(0);
    expect(body.summary).toBe('No changed files.');
    expect(body.downstream).toEqual([]);
    await pg.handle.db
      .delete(t.pullRequests)
      .where(and(eq(t.pullRequests.id, empty!.id), eq(t.pullRequests.number, 9001)));
    await app.close();
  });

  it('404s an unknown PR', async () => {
    const app = await appWith(RESULT);
    const res = await app.inject({ method: 'GET', url: '/pulls/00000000-0000-0000-0000-000000000000/blast' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: { code: 'not_found' } });
    await app.close();
  });
});
