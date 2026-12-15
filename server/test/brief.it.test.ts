import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockEmbedder, MockGitHubClient, MockLLMProvider, MockSecretsProvider } from '../src/adapters/mocks.js';
import type { RepoIntel, BlastResult } from '../src/modules/repo-intel/types.js';
import { PrBriefResponse, type BriefModelOutput } from '@devdigest/shared';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const BLAST: BlastResult = {
  changedSymbols: [{ name: 'rateLimit', file: 'src/middleware/ratelimit.ts', kind: 'function' }],
  callers: [{ file: 'src/api/public/index.ts', symbol: 'publicRouter', viaSymbol: 'rateLimit', line: 23, rank: 0.9 }],
  impactedEndpoints: [],
  factsBySymbol: { rateLimit: { endpoints: [], crons: [] } },
  degraded: false,
};

/** Paths come from the seeded `pr_files` of PR #482. */
const OUTPUT: BriefModelOutput = {
  summary: 'Adds a token-bucket rate limiter to the public API.',
  risks: [
    {
      kind: 'security',
      title: 'Secret in config',
      explanation: 'A key is committed.',
      severity: 'high',
      file_refs: ['src/config.ts'],
    },
    { kind: 'x', title: 'Ghost', explanation: 'Made up.', severity: 'low', file_refs: ['ghost.ts'] },
  ],
  review_focus: [
    { file: 'src/middleware/ratelimit.ts', line: null, reason: 'Core limiter' },
    { file: 'src/api/public/index.ts', line: 23, reason: 'Caller' },
  ],
};

/** PR Brief routes and cache (specs/pr-brief/spec.md). */
d('PR Brief /pulls/:id/brief (Testcontainers pg)', () => {
  let pg: PgFixture;
  let prId: string;
  let workspaceId: string;
  let repoId: string;
  let headSha: string;
  let n = 9100;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [pr] = await pg.handle.db.select().from(t.pullRequests).where(eq(t.pullRequests.number, 482));
    prId = pr!.id;
    workspaceId = pr!.workspaceId;
    repoId = pr!.repoId;
    headSha = pr!.headSha;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  function appWith(llm: MockLLMProvider | null = new MockLLMProvider('openai', { structured: OUTPUT }), extra = {}) {
    const repoIntel = {
      getBlastRadius: async () => BLAST,
      getIndexState: async () => ({ lastIndexedSha: 'deadbeef' }),
    } as unknown as RepoIntel;
    return buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        repoIntel,
        github: new MockGitHubClient(),
        ...(llm ? { llm: { openai: llm } } : {}),
        ...extra,
      },
    });
  }

  async function freshPr(withFiles = false) {
    const [pr] = await pg.handle.db
      .insert(t.pullRequests)
      .values({ workspaceId, repoId, number: n++, title: 'fresh', author: 'a', branch: 'b', base: 'main', headSha: 'f00d' })
      .returning();
    if (withFiles) {
      await pg.handle.db.insert(t.prFiles).values({ prId: pr!.id, path: 'src/config.ts', additions: 1, deletions: 0 });
    }
    return pr!.id;
  }

  const briefRow = async (id: string) =>
    (await pg.handle.db.select().from(t.prBrief).where(eq(t.prBrief.prId, id)))[0]?.json as
      | Record<string, unknown>
      | undefined;

  it('GET with no brief → 200 { brief: null, stale: false } (AC-2)', async () => {
    const app = await appWith();
    const res = await app.inject({ method: 'GET', url: `/pulls/${prId}/brief` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ brief: null, stale: false, current_head_sha: headSha });
    await app.close();
  });

  it('POST generates, stores and returns the brief; a second POST replaces it (AC-4, AC-5, AC-6, AC-14, AC-21)', async () => {
    const llm = new MockLLMProvider('openai', { structured: OUTPUT });
    const app = await appWith(llm);
    const res = await app.inject({ method: 'POST', url: `/pulls/${prId}/brief` });
    expect(res.statusCode).toBe(200);
    const body = PrBriefResponse.parse(res.json());
    expect(body.brief!.head_sha).toBe(headSha);
    expect(body.brief!.model).toBe('openai/gpt-4.1');
    expect(body.brief!.risks.map((r) => r.title)).toEqual(['Secret in config']);
    expect(body.brief!.review_focus.map((f) => f.file)).toEqual(['src/middleware/ratelimit.ts', 'src/api/public/index.ts']);
    // Seed repo has no clone; the seed PR body links no issue; no Intent.
    expect(body.brief!.missing_sources).toEqual(['intent', 'smart_diff', 'linked_issue', 'project_context']);
    expect(llm.calls.filter((c) => c.method === 'completeStructured')).toHaveLength(1);
    const row = await briefRow(prId);
    expect(row).toEqual(body.brief);
    // P2 fields are persisted (AC-30, AC-36, AC-47).
    expect(row!.usage).toEqual({ tokens_in: 100, tokens_out: 50, cost_usd: 0.001 });
    expect(row!.dropped).toEqual({ risks: 1, review_focus: 0 });
    const inputTokens = row!.input_tokens as Record<string, number>;
    expect(inputTokens.total).toBeGreaterThan(0);
    expect(inputTokens.total).toBeLessThanOrEqual(8_000);
    expect(Object.keys(inputTokens).sort()).toEqual(
      ['blast', 'body', 'docs', 'files', 'findings', 'linked_issue', 'system', 'title', 'total'].sort(),
    );

    const res2 = await app.inject({ method: 'POST', url: `/pulls/${prId}/brief` });
    expect(res2.statusCode).toBe(200);
    const rows = await pg.handle.db.select().from(t.prBrief).where(eq(t.prBrief.prId, prId));
    expect(rows).toHaveLength(1);
    expect(llm.calls.filter((c) => c.method === 'completeStructured')).toHaveLength(2);
    await app.close();
  });

  it('GET returns the stored brief without a model call (AC-1)', async () => {
    const llm = new MockLLMProvider('openai', { structured: OUTPUT });
    const app = await appWith(llm);
    const res = await app.inject({ method: 'GET', url: `/pulls/${prId}/brief` });
    expect(res.statusCode).toBe(200);
    const body = PrBriefResponse.parse(res.json());
    expect(body.brief).toEqual(await briefRow(prId));
    expect(llm.calls).toHaveLength(0);
    await app.close();
  });

  it('404s an unknown PR and a PR of another workspace on GET and POST (AC-3)', async () => {
    const db = pg.handle.db;
    const [other] = await db.insert(t.workspaces).values({ name: 'Other brief ws' }).returning();
    const [otherRepo] = await db
      .insert(t.repos)
      .values({ workspaceId: other!.id, owner: 'o', name: 'r', fullName: 'o/r' })
      .returning();
    const [otherPr] = await db
      .insert(t.pullRequests)
      .values({ workspaceId: other!.id, repoId: otherRepo!.id, number: 1, title: 't', author: 'a', branch: 'b', base: 'main', headSha: 'x' })
      .returning();
    await db.insert(t.prFiles).values({ prId: otherPr!.id, path: 'a.ts', additions: 1, deletions: 0 });
    const llm = new MockLLMProvider('openai', { structured: OUTPUT });
    const app = await appWith(llm);
    for (const id of ['00000000-0000-0000-0000-000000000000', otherPr!.id]) {
      expect((await app.inject({ method: 'GET', url: `/pulls/${id}/brief` })).statusCode).toBe(404);
      expect((await app.inject({ method: 'POST', url: `/pulls/${id}/brief` })).statusCode).toBe(404);
    }
    expect(llm.calls).toHaveLength(0);
    await app.close();
  });

  it('POST without pr_files → 409, no model call (AC-9)', async () => {
    const id = await freshPr(false);
    const llm = new MockLLMProvider('openai', { structured: OUTPUT });
    const app = await appWith(llm);
    const res = await app.inject({ method: 'POST', url: `/pulls/${id}/brief` });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('conflict');
    expect(llm.calls).toHaveLength(0);
    await app.close();
  });

  it('missing API key → config_error mentioning Settings (AC-8)', async () => {
    const id = await freshPr(true);
    const app = await appWith(null, { secrets: new MockSecretsProvider({}) });
    const res = await app.inject({ method: 'POST', url: `/pulls/${id}/brief` });
    expect(res.statusCode).toBe(500);
    expect(res.json().error.code).toBe('config_error');
    expect(res.json().error.message).toContain('Settings');
    expect(await briefRow(id)).toBeUndefined();
    await app.close();
  });

  it('model failure → external_service_error envelope, previous row unchanged (AC-7)', async () => {
    const before = await briefRow(prId);
    expect(before).toBeDefined();
    const llm = new MockLLMProvider('openai', { structured: OUTPUT, structuredError: new Error('provider down') });
    const app = await appWith(llm);
    const res = await app.inject({ method: 'POST', url: `/pulls/${prId}/brief` });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ error: { code: 'external_service_error' } });
    expect(await briefRow(prId)).toEqual(before);
    await app.close();
  });

  it('a model timeout → 502 with a timeout message in time, row unchanged, next POST works (SPEC-05 AC-32, AC-33)', async () => {
    const before = await briefRow(prId);
    expect(before).toBeDefined();
    const llm = new MockLLMProvider('openai', { structured: OUTPUT, hang: 'until-abort', hangCalls: 1 });
    const app = await appWith(llm, { deadlines: { briefTimeoutMs: 200 } });
    const t0 = Date.now();
    const res = await app.inject({ method: 'POST', url: `/pulls/${prId}/brief` });
    expect(Date.now() - t0).toBeLessThan(200 + 5_000);
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ error: { code: 'external_service_error', message: expect.stringMatching(/timed out/) } });
    expect(await briefRow(prId)).toEqual(before);
    const again = await app.inject({ method: 'POST', url: `/pulls/${prId}/brief` });
    expect(again.statusCode).toBe(200);
    await app.close();
  });

  it('concurrent POSTs for one PR → one 409 brief_in_progress (AC-10)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const llm = new MockLLMProvider('openai', { structured: OUTPUT, structuredGate: gate });
    const app = await appWith(llm);
    const first = app.inject({ method: 'POST', url: `/pulls/${prId}/brief` });
    while (llm.calls.length === 0) await new Promise((r) => setTimeout(r, 5));
    const second = await app.inject({ method: 'POST', url: `/pulls/${prId}/brief` });
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe('brief_in_progress');
    release();
    expect((await first).statusCode).toBe(200);
    await app.close();
  });

  it('stored JSON of another shape → brief: null (AC-12)', async () => {
    const id = await freshPr(false);
    await pg.handle.db.insert(t.prBrief).values({ prId: id, json: { foo: 1 } });
    const app = await appWith();
    const res = await app.inject({ method: 'GET', url: `/pulls/${id}/brief` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ brief: null, stale: false, current_head_sha: 'f00d' });
    await app.close();
  });

  it('GET is stale after the head moves (AC-13)', async () => {
    await pg.handle.db.update(t.pullRequests).set({ headSha: 'moved-1' }).where(eq(t.pullRequests.id, prId));
    const app = await appWith();
    const body = (await app.inject({ method: 'GET', url: `/pulls/${prId}/brief` })).json();
    expect(body.stale).toBe(true);
    expect(body.current_head_sha).toBe('moved-1');
    expect(body.brief.head_sha).toBe(headSha);
    await pg.handle.db.update(t.pullRequests).set({ headSha }).where(eq(t.pullRequests.id, prId));
    await app.close();
  });

  it('POST is stale when the head moves while the model runs (AC-13, CMR-4)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const llm = new MockLLMProvider('openai', { structured: OUTPUT, structuredGate: gate });
    const app = await appWith(llm);
    const pending = app.inject({ method: 'POST', url: `/pulls/${prId}/brief` });
    while (llm.calls.length === 0) await new Promise((r) => setTimeout(r, 5));
    await pg.handle.db.update(t.pullRequests).set({ headSha: 'moved-2' }).where(eq(t.pullRequests.id, prId));
    release();
    const res = await pending;
    expect(res.statusCode).toBe(200);
    const body = PrBriefResponse.parse(res.json());
    expect(body.stale).toBe(true);
    expect(body.current_head_sha).toBe('moved-2');
    expect(body.brief!.head_sha).toBe(headSha);
    await pg.handle.db.update(t.pullRequests).set({ headSha }).where(eq(t.pullRequests.id, prId));
    await app.close();
  });
});
