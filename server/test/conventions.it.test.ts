import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { waitForPrRuns } from './helpers/runs.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockEmbedder, MockGitClient, MockLLMProvider } from '../src/adapters/mocks.js';
import { DrizzleConventionsRepository } from '../src/modules/conventions/repository.js';
import type { ConventionList, Review } from '@devdigest/shared';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const APPROVE: Review = { verdict: 'approve', summary: 'ok', score: 100, findings: [] };
const DIFF = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,1 +1,2 @@
 export const a = 1;
+export const b = 2;`;

const USERS_TS = [
  "import { NotFoundError } from './errors.js';",
  '',
  'export async function getUser(id: string) {',
  '  const row = await db.users.find(id);',
  "  if (!row) throw new NotFoundError('User not found');",
  '  return row;',
  '}',
].join('\n');
const ORDERS_TS = "export const listOrders = async () => db.orders.findMany();\n";

/** One grounded candidate, one with a fake snippet, one citing a file that was never sent. */
const EXTRACTION = {
  candidates: [
    {
      rule: 'Throw NotFoundError when a row is missing',
      category: 'error handling',
      evidence_path: 'src/users.ts',
      evidence_snippet: "if (!row) throw new NotFoundError('User not found');",
      confidence: 0.8,
    },
    {
      rule: 'Data access returns Result<T, ApiError>',
      category: 'api layer',
      evidence_path: 'src/orders.ts',
      evidence_snippet: 'return ok(items);',
      confidence: 0.9,
    },
    {
      rule: 'Redis goes through a singleton',
      category: 'data access',
      evidence_path: 'src/lib/redis.ts',
      evidence_snippet: 'export const redis = new Redis();',
      confidence: 0.7,
    },
  ],
};

/** Conventions Extractor (docs/features/conventions-extractor/spec.md). */
d('conventions (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let clone: string;
  let repoId: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;

    clone = await mkdtemp(join(tmpdir(), 'conv-clone-'));
    await mkdir(join(clone, 'src'));
    await writeFile(join(clone, 'src/users.ts'), USERS_TS);
    await writeFile(join(clone, 'src/orders.ts'), ORDERS_TS);
    await writeFile(join(clone, 'tsconfig.json'), '{ "compilerOptions": { "strict": true } }');

    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: 'conv-repo', fullName: 'acme/conv-repo', clonePath: clone })
      .returning();
    repoId = repo!.id;
    // What the indexer would have written: ranked files (a test file is filtered out by repo-intel).
    await pg.handle.db.insert(t.fileRank).values(
      ['src/users.ts', 'src/orders.ts', 'src/users.test.ts'].map((filePath, i) => ({
        repoId,
        filePath,
        pagerank: 1 - i / 10,
        hotness: 0,
        rank: 1 - i / 10,
        percentile: 90 - i,
      })),
    );
  });
  afterAll(async () => {
    await pg?.stop();
    if (clone) await rm(clone, { recursive: true, force: true });
  });

  function appWith(llm: MockLLMProvider) {
    return buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: { embedder: new MockEmbedder(), git: new MockGitClient({ diff: DIFF }), llm: { openai: llm } },
    });
  }
  const mockLlm = () =>
    new MockLLMProvider('openai', { structured: APPROVE, structuredBySchema: { ConventionExtraction: EXTRACTION } });

  it('shows an empty list before the first run', async () => {
    const app = await appWith(mockLlm());
    const res = await app.inject({ method: 'GET', url: `/repos/${repoId}/conventions` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ candidates: [], last_scan_at: null, sample_count: 0 });
    await app.close();
  });

  it('extracts with one model call over code-picked files and stores only grounded candidates', async () => {
    const llm = mockLlm();
    const app = await appWith(llm);
    const res = await app.inject({ method: 'POST', url: `/repos/${repoId}/conventions/extract` });
    expect(res.statusCode).toBe(200);
    const list = res.json<ConventionList>();

    const calls = llm.calls.filter((c) => c.method === 'completeStructured');
    expect(calls).toHaveLength(1);
    const user = (calls[0]!.req as { messages: { content: string }[] }).messages[1]!.content;
    expect(user).toContain('<untrusted source="src/users.ts">');
    expect(user).toContain('<untrusted source="tsconfig.json">');
    expect(user).not.toContain('users.test.ts');

    expect(list.candidates).toHaveLength(1);
    expect(list.candidates[0]).toMatchObject({
      rule: 'Throw NotFoundError when a row is missing',
      evidence_path: 'src/users.ts',
      evidence_start_line: 5,
      evidence_end_line: 5,
      status: 'pending',
      accepted: false,
    });
    expect(list.run).toEqual({ sent_files: 3, returned: 3, grounded: 1, added: 1 });
    expect(list.sample_count).toBe(3);
    expect(list.last_scan_at).not.toBeNull();
    await app.close();
  });

  it('accepts, rejects and edits a candidate; re-scan does not duplicate kept ones', async () => {
    const app = await appWith(mockLlm());
    const [c] = (await app.inject({ method: 'GET', url: `/repos/${repoId}/conventions` })).json<ConventionList>()
      .candidates;

    const edited = await app.inject({
      method: 'PATCH',
      url: `/conventions/${c!.id}`,
      payload: { rule: 'Throw NotFoundError (never return null) when a row is missing', status: 'accepted' },
    });
    expect(edited.statusCode).toBe(200);
    expect(edited.json()).toMatchObject({ status: 'accepted', accepted: true });

    const rescan = (await app.inject({ method: 'POST', url: `/repos/${repoId}/conventions/extract` })).json<ConventionList>();
    // Same evidence as the accepted row → skipped, even though the rule text was edited.
    expect(rescan.candidates).toHaveLength(1);
    expect(rescan.run?.added).toBe(0);

    const rejected = await app.inject({ method: 'PATCH', url: `/conventions/${c!.id}`, payload: { status: 'rejected' } });
    expect(rejected.json()).toMatchObject({ status: 'rejected', accepted: false });

    expect((await app.inject({ method: 'PATCH', url: `/conventions/${c!.id}`, payload: {} })).statusCode).toBe(422);
    expect(
      (await app.inject({ method: 'PATCH', url: `/conventions/${crypto.randomUUID()}`, payload: { status: 'accepted' } }))
        .statusCode,
    ).toBe(404);
    await app.close();
  });

  it('concurrent re-scan writes leave one pending set (per-repo lock)', async () => {
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: 'conv-race', fullName: 'acme/conv-race' })
      .returning();
    const store = new DrizzleConventionsRepository(pg.handle.db);
    const candidate = {
      rule: 'Throw NotFoundError when a row is missing',
      category: 'error handling',
      evidencePath: 'src/users.ts',
      evidenceSnippet: "  if (!row) throw new NotFoundError('User not found');",
      evidenceStartLine: 5,
      evidenceEndLine: 5,
      confidence: 0.8,
    };
    // Without the lock, each transaction deletes only the pending rows it can see
    // and inserts its own, so overlapping runs leave several copies.
    await Promise.all(
      Array.from({ length: 10 }, () => store.replacePending(workspaceId, repo!.id, () => [candidate], 2)),
    );
    const rows = await store.listByRepo(workspaceId, repo!.id);
    expect(rows.filter((r) => r.candidate.status === 'pending')).toHaveLength(1);
  });

  it('refuses to run on a repo that is not indexed (409, no model call)', async () => {
    const llm = mockLlm();
    const app = await appWith(llm);
    const [bare] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: 'bare', fullName: 'acme/bare', clonePath: clone })
      .returning();
    const res = await app.inject({ method: 'POST', url: `/repos/${bare!.id}/conventions/extract` });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('conflict');
    expect(llm.calls.filter((c) => c.method === 'completeStructured')).toHaveLength(0);
    await app.close();
  });

  it('a convention skill (type convention, source extracted) reaches the review prompt and trace', async () => {
    const llm = mockLlm();
    const app = await appWith(llm);
    const skill = await app.inject({
      method: 'POST',
      url: '/skills',
      payload: {
        name: 'repo-conventions',
        description: 'Flag changes that break the house conventions of acme/conv-repo',
        type: 'convention',
        source: 'extracted',
        body: '# repo-conventions\n\n## error handling\nCONV-RULE-NOTFOUND',
      },
    });
    expect(skill.statusCode).toBe(201);
    expect(skill.json()).toMatchObject({ type: 'convention', source: 'extracted' });

    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: 'Conv', provider: 'openai', model: 'gpt-4.1', system_prompt: 'AGENT-SYS' },
      })
    ).json();
    await app.inject({ method: 'POST', url: `/agents/${agent.id}/skills`, payload: { skill_ids: [skill.json().id] } });

    const [pr] = await pg.handle.db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId,
        number: 1,
        title: 'b',
        author: 'dev',
        branch: 'f',
        base: 'main',
        headSha: 'abc',
        additions: 1,
        deletions: 0,
        filesCount: 1,
        status: 'needs_review',
      })
      .returning();
    const body = (
      await app.inject({ method: 'POST', url: `/pulls/${pr!.id}/review`, payload: { agentId: agent.id } })
    ).json();
    const runId: string = body.runs[0].run_id;
    await waitForPrRuns(pg.handle.db, pr!.id, { expected: 1 });
    const [run] = await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.id, runId));
    expect(run!.status).toBe('done');

    // The run is marked done before its final trace is saved: poll for the trace.
    let trace: { prompt_assembly?: { skills: string | null } } = {};
    for (let i = 0; i < 200 && !trace.prompt_assembly?.skills; i++) {
      trace = (await app.inject({ method: 'GET', url: `/runs/${runId}/trace` })).json();
      if (!trace.prompt_assembly?.skills) await new Promise((r) => setTimeout(r, 25));
    }
    if (!trace.prompt_assembly) throw new Error('trace not saved');
    expect(trace.prompt_assembly.skills).toContain('repo-conventions');
    expect(trace.prompt_assembly.skills).toContain('CONV-RULE-NOTFOUND');
    await app.close();
  });
});
