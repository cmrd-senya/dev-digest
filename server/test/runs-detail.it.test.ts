import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { waitForPrRuns } from './helpers/runs.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockLLMProvider, MockEmbedder, MockGitClient } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';
import { RunDetail, type Review } from '@devdigest/shared';

/**
 * GET /runs/:id (docs/features/devdigest-mcp, R4): one run + the review it
 * produced. The MCP server polls it to wait for a run and read its findings.
 */

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const DIFF = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -10,3 +10,4 @@
   port: 3000,
+  stripeKey: "sk_live_xxx",
   redisUrl: x,`;

/** One grounded CRITICAL (line 11) and one hallucinated finding (line 999). */
const REVIEW_FIXTURE: Review = {
  verdict: 'approve',
  summary: 'Hardcoded Stripe secret introduced.',
  score: 99,
  findings: [
    {
      id: 'f-valid',
      severity: 'CRITICAL',
      category: 'security',
      title: 'Hardcoded Stripe secret key',
      file: 'src/config.ts',
      start_line: 11,
      end_line: 11,
      rationale: 'A live Stripe key is committed in source.',
      suggestion: 'Move the key to an environment variable.',
      confidence: 0.95,
      kind: 'finding',
    },
    {
      id: 'f-halluc',
      severity: 'WARNING',
      category: 'bug',
      title: 'Phantom finding',
      file: 'src/config.ts',
      start_line: 999,
      end_line: 999,
      rationale: 'This line does not exist in the diff.',
      confidence: 0.5,
      kind: 'finding',
    },
  ],
};

let seq = 0;

d('GET /runs/:id (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  function appWith(structured: unknown) {
    return buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient({ diff: DIFF }),
        llm: { openai: new MockLLMProvider('openai', { structured }) },
      },
    });
  }

  async function startRun(structured: unknown) {
    const db = pg.handle.db;
    const name = `runs-detail-${seq++}`;
    const [repo] = await db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}` })
      .returning();
    const [pr] = await db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId: repo!.id,
        number: 7,
        title: 'Add config',
        author: 'dev',
        branch: 'feat/config',
        base: 'main',
        headSha: 'abc123',
        additions: 1,
        deletions: 0,
        filesCount: 1,
        status: 'needs_review',
      })
      .returning();
    await db.insert(t.prFiles).values({
      prId: pr!.id,
      path: 'src/config.ts',
      additions: 1,
      deletions: 0,
      patch: '@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: "sk_live_xxx",\n   redisUrl: x,',
    });

    const app = await appWith(structured);
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: `Sec ${name}`, provider: 'openai', model: 'gpt-4.1', system_prompt: 'sec' },
      })
    ).json();
    const started = await app.inject({
      method: 'POST',
      url: `/pulls/${pr!.id}/review`,
      payload: { agentId: agent.id },
    });
    expect(started.statusCode).toBe(200);
    const runId: string = started.json().runs[0].run_id;
    return { app, pr: pr!, agent, runId };
  }

  it('done run: returns the run and its grounded review', async () => {
    const { app, pr, agent, runId } = await startRun(REVIEW_FIXTURE);
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });

    const res = await app.inject({ method: 'GET', url: `/runs/${runId}` });
    expect(res.statusCode).toBe(200);
    const body = RunDetail.parse(res.json());

    expect(body.run.run_id).toBe(runId);
    expect(body.run.pr_id).toBe(pr.id);
    expect(body.run.pr_number).toBe(7);
    expect(body.run.repo).toMatch(/^acme\/runs-detail-\d+$/);
    expect(body.run.agent_id).toBe(agent.id);
    expect(body.run.status).toBe('done');
    expect(body.run.blockers).toBeGreaterThan(0);
    // Score comes from the grounded findings, not the model's 99.
    expect(body.run.score).toBe(65);

    expect(body.review).not.toBeNull();
    expect(body.review!.run_id).toBe(runId);
    expect(body.review!.findings).toHaveLength(1);
    expect(body.review!.findings[0]!.start_line).toBe(11);

    await app.close();
  });

  it('failed run: review is null and the error is reported', async () => {
    const { app, pr, runId } = await startRun({ nope: true });
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });

    const body = RunDetail.parse((await app.inject({ method: 'GET', url: `/runs/${runId}` })).json());
    expect(body.run.status).toBe('failed');
    expect(body.run.error).toBeTruthy();
    expect(body.review).toBeNull();

    await app.close();
  });

  it('unknown run and a run of another workspace: 404', async () => {
    const app = await appWith(REVIEW_FIXTURE);

    const missing = await app.inject({
      method: 'GET',
      url: '/runs/00000000-0000-4000-8000-000000000000',
    });
    expect(missing.statusCode).toBe(404);

    const [otherWs] = await pg.handle.db.insert(t.workspaces).values({ name: 'other-runs' }).returning();
    const [foreign] = await pg.handle.db
      .insert(t.agentRuns)
      .values({ workspaceId: otherWs!.id, status: 'done', source: 'local' })
      .returning();
    const res = await app.inject({ method: 'GET', url: `/runs/${foreign!.id}` });
    expect(res.statusCode).toBe(404);

    await app.close();
  });
});
