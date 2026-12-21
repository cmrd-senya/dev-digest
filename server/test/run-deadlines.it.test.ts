import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Review, StructuredRequest } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { waitForPrRuns } from './helpers/runs.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockLLMProvider, MockEmbedder, MockGitClient, type MockLLMOptions } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';
import type { DeadlineOverrides } from '../src/platform/container.js';
import { ReviewRepository } from '../src/modules/reviews/repository.js';
import { ReviewRunExecutor, RunCancelledError } from '../src/modules/reviews/run-executor.js';

/**
 * SPEC-05: agent model deadline, per-provider attempt bound, cancel of an
 * in-flight model call and the completeAgentRun guard (AC-37, AC-38, AC-39).
 * Real Postgres, mock LLM, real timers with ms-scale limits.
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

const REVIEW_FIXTURE: Review = {
  verdict: 'request_changes',
  summary: 'Hardcoded Stripe secret introduced.',
  score: 42,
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
      confidence: 0.95,
      kind: 'finding',
    },
  ],
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let repoSeq = 0;

d('LLM call deadlines in the run executor (SPEC-05, Testcontainers pg)', () => {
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

  async function setupRepoAndPr() {
    const db = pg.handle.db;
    const name = `deadlines-${repoSeq++}`;
    const [repo] = await db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}` })
      .returning();
    const [pr] = await db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId: repo!.id,
        number: 482,
        title: 'Add rate limiting',
        author: 'marisa.koch',
        branch: 'feat/rl',
        base: 'main',
        headSha: 'a1b2c3d4',
        additions: 1,
        deletions: 0,
        filesCount: 1,
        status: 'needs_review',
        body: 'Add rate limiting.',
      })
      .returning();
    await db.insert(t.prFiles).values({
      prId: pr!.id,
      path: 'src/config.ts',
      additions: 1,
      deletions: 0,
      patch: '@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: "sk_live_xxx",\n   redisUrl: x,',
    });
    // SPEC-06: a current intent row makes the review's intent step `cached`, so
    // no classifier call happens and calls[0] stays the review call.
    await db.insert(t.prIntent).values({
      prId: pr!.id,
      intent: 'Add rate limiting.',
      inScope: [],
      outOfScope: [],
      headSha: 'a1b2c3d4',
      confidence: 'low',
      sources: [],
      missingContext: [],
      createdAt: new Date(),
    });
    return { repo: repo!, pr: pr! };
  }

  function appWith(mock: MockLLMProvider, deadlines: DeadlineOverrides) {
    return buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient({ diff: DIFF }),
        llm: { openai: mock, openrouter: mock },
        deadlines,
      },
    });
  }

  async function createAgent(app: Awaited<ReturnType<typeof buildApp>>, name: string, provider = 'openai') {
    const res = await app.inject({
      method: 'POST',
      url: '/agents',
      payload: { name, provider, model: provider === 'openrouter' ? 'deepseek/deepseek-v4-flash' : 'gpt-4.1', system_prompt: 'sec' },
    });
    expect(res.statusCode).toBe(201);
    const [row] = await pg.handle.db.select().from(t.agents).where(eq(t.agents.id, res.json().id));
    return row!;
  }

  /** Queue runs for the agents and execute them in order, as the route does in the background. */
  async function setupBatch(
    mockOpts: MockLLMOptions,
    deadlines: DeadlineOverrides,
    agents: { name: string; provider?: string }[],
  ) {
    const mock = new MockLLMProvider('openai', mockOpts);
    const app = await appWith(mock, deadlines);
    const { repo, pr } = await setupRepoAndPr();
    const reviewRepo = new ReviewRepository(pg.handle.db);
    const jobs: Parameters<ReviewRunExecutor['executeRuns']>[3] = [];
    for (const a of agents) {
      const agent = await createAgent(app, a.name, a.provider);
      const runId = await reviewRepo.createAgentRun({
        workspaceId,
        agentId: agent.id,
        prId: pr.id,
        provider: agent.provider,
        model: agent.model,
      });
      jobs.push({ agent, runId });
    }
    const executor = new ReviewRunExecutor(app.container, reviewRepo, app.container.agentsRepo, deadlines);
    const run = () => executor.executeRuns(workspaceId, pr, repo, jobs);
    return { app, mock, pr, jobs, run, reviewRepo };
  }

  const runRow = async (runId: string) =>
    (await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.id, runId)))[0]!;
  const reviewsFor = (runId: string) => pg.handle.db.select().from(t.reviews).where(eq(t.reviews.runId, runId));
  const bufferText = (app: Awaited<ReturnType<typeof buildApp>>, runId: string) =>
    app.container.runBus.buffer(runId).map((e) => e.msg);

  async function traceLog(reviewRepo: ReviewRepository, runId: string) {
    for (let i = 0; i < 100; i++) {
      const trace = await reviewRepo.getRunTrace(runId);
      if (trace) return trace.log;
      await sleep(20);
    }
    throw new Error('trace not saved');
  }

  it('an attempt timeout fails the first agent and the batch continues (AC-37: AC-15, AC-19…AC-21, AC-25…AC-27)', async () => {
    const { app, mock, jobs, run, reviewRepo } = await setupBatch(
      { structured: REVIEW_FIXTURE, hang: 'until-abort', hangCalls: 1 },
      { reviewLlmTimeoutMs: 150, agentModelDeadlineMs: 2_000 },
      [{ name: 'First' }, { name: 'Second' }],
    );
    await run();
    const [first, second] = [await runRow(jobs[0]!.runId), await runRow(jobs[1]!.runId)];

    expect(first.status).toBe('failed');
    expect(first.error).toBe('Model call timed out after 1 s');
    expect(first.costUsd).toBeNull();
    expect(first.tokensIn).toBe(0);
    expect(first.tokensOut).toBe(0);
    expect(first.findingsCount).toBe(0);
    const log = await traceLog(reviewRepo, jobs[0]!.runId);
    expect(log.some((e) => e.kind === 'error' && e.msg.includes('Model call timed out after 1 s'))).toBe(true);

    expect(second.status).toBe('done');

    const req = mock.calls[0]!.req as StructuredRequest<unknown>;
    expect(req.timeoutMs).toBe(150);
    expect(req.maxTokens).toBe(8192);
    expect(req.signal).toBeInstanceOf(AbortSignal);
    expect(bufferText(app, jobs[0]!.runId)).toContain('Model limits: 1 s per call, 2 s per agent');
    await app.close();
  });

  it('an openrouter agent gets the stream bound and the streaming limits line (AC-19, AC-20)', async () => {
    const { app, mock, jobs, run } = await setupBatch(
      { structured: REVIEW_FIXTURE },
      { reviewStreamTimeoutMs: 900, agentModelDeadlineMs: 2_000 },
      [{ name: 'Router', provider: 'openrouter' }],
    );
    await run();
    expect((await runRow(jobs[0]!.runId)).status).toBe('done');
    expect((mock.calls[0]!.req as StructuredRequest<unknown>).timeoutMs).toBe(900);
    expect(bufferText(app, jobs[0]!.runId)).toContain(
      'Model limits: streaming, 60 s idle (120 s to first token), 1 s per call, 2 s per agent',
    );
    await app.close();
  });

  it('the agent deadline fails the run with its own message (AC-22)', async () => {
    const { app, jobs, run } = await setupBatch(
      { structured: REVIEW_FIXTURE, hang: 'until-abort' },
      { reviewLlmTimeoutMs: 5_000, agentModelDeadlineMs: 200 },
      [{ name: 'Slow' }],
    );
    await run();
    const row = await runRow(jobs[0]!.runId);
    expect(row.status).toBe('failed');
    expect(row.error).toBe('Agent run exceeded the 1 s model deadline');
    await app.close();
  });

  it('a provider that ignores the signal does not hold the batch; its late result is dropped (AC-38: AC-23, AC-24)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { app, jobs, run } = await setupBatch(
      { structured: REVIEW_FIXTURE, hang: 'ignore-signal', structuredGate: gate },
      { reviewLlmTimeoutMs: 5_000, agentModelDeadlineMs: 200 },
      [{ name: 'Deaf' }],
    );
    const runId = jobs[0]!.runId;
    const t0 = Date.now();
    await run();
    expect(Date.now() - t0).toBeLessThan(200 + 1_000); // deadline + 1 s (includes pre-work)
    const row = await runRow(runId);
    expect(row.status).toBe('failed');
    expect(row.error).toBe('Agent run exceeded the 1 s model deadline');
    const bufferLen = app.container.runBus.buffer(runId).length;

    release();
    await sleep(200);
    expect(await reviewsFor(runId)).toHaveLength(0);
    const after = await runRow(runId);
    expect(after).toEqual(row);
    expect(app.container.runBus.buffer(runId).length).toBe(bufferLen);
    await app.close();
  });

  it('cancel during the model call aborts it and stays cancelled (AC-39: AC-28…AC-30)', async () => {
    const mock = new MockLLMProvider('openai', { structured: REVIEW_FIXTURE, hang: 'until-abort' });
    const app = await appWith(mock, { reviewLlmTimeoutMs: 5_000, agentModelDeadlineMs: 5_000 });
    const { pr } = await setupRepoAndPr();
    const agent = await createAgent(app, 'Cancelme');
    const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } });
    expect(res.statusCode).toBe(200);
    const runId = res.json().runs[0].run_id as string;

    for (let i = 0; i < 200 && mock.calls.length === 0; i++) await sleep(10);
    expect(mock.calls.length).toBeGreaterThan(0);
    const cancel = await app.inject({ method: 'POST', url: `/runs/${runId}/cancel` });
    expect(cancel.statusCode).toBeLessThan(300);
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });

    const row = await runRow(runId);
    expect(row.status).toBe('cancelled');
    expect(row.error).toBe('Cancelled by user');
    const signal = (mock.calls[0]!.req as StructuredRequest<unknown>).signal!;
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBeInstanceOf(RunCancelledError);

    await sleep(200);
    const later = await runRow(runId);
    expect(later.status).toBe('cancelled');
    expect(later.error).toBe('Cancelled by user');
    expect(await reviewsFor(runId)).toHaveLength(0);
    await app.close();
  });

  it('completeAgentRun leaves a non-running row alone (AC-30)', async () => {
    const { pr } = await setupRepoAndPr();
    const reviewRepo = new ReviewRepository(pg.handle.db);
    const runId = await reviewRepo.createAgentRun({ workspaceId, agentId: null, prId: pr.id, provider: 'openai', model: 'gpt-4.1' });
    expect(await reviewRepo.cancelRunIfRunning(runId)).toBe(true);
    const ok = await reviewRepo.completeAgentRun(runId, {
      status: 'failed',
      durationMs: 1,
      tokensIn: 0,
      tokensOut: 0,
      costUsd: null,
      findingsCount: 0,
      grounding: '0/0 passed',
      error: 'late',
    });
    expect(ok).toBe(false);
    const row = await runRow(runId);
    expect(row.status).toBe('cancelled');
    expect(row.error).toBe('Cancelled by user');
  });
});
