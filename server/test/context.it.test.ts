import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { waitForPrRuns } from './helpers/runs.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockEmbedder, MockGitClient, MockLLMProvider } from '../src/adapters/mocks.js';
import type { Review } from '@devdigest/shared';
import { DrizzleContextRepository } from '../src/modules/context/repository.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;
const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

const DIFF = `diff --git a/src/sum.ts b/src/sum.ts
--- a/src/sum.ts
+++ b/src/sum.ts
@@ -1,2 +1,3 @@
 export function sum(a: number[]) {
+  if (a.length === 0) return 0;
   return a.reduce((x, y) => x + y);`;

const APPROVE: Review = { verdict: 'approve', summary: 'ok', score: 100, findings: [] };

type Trace = {
  prompt_assembly?: { specs: string | null; specs_tokens?: number | null };
  specs_read: string[];
  specs_missing?: string[] | null;
};

/** Project Context (specs/project-context/spec.md): routes, attachments, run-time specs. */
d('project context (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let clone: string;
  let repoId: string;
  let seedRepoId: string;
  let prNumber = 100;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
    const [seedRepo] = await pg.handle.db.select().from(t.repos).where(eq(t.repos.workspaceId, workspaceId));
    seedRepoId = seedRepo!.id;

    clone = await mkdtemp(join(tmpdir(), 'ctx-it-'));
    await mkdir(join(clone, 'specs'));
    await mkdir(join(clone, 'docs'));
    await writeFile(join(clone, 'specs', 'a.md'), '# A\nRate-limited responses MUST return 429.');
    await writeFile(join(clone, 'docs', 'b.md'), '# B\nArchitecture notes.');
    await writeFile(join(clone, 'LEARNINGS.md'), '# Learnings');
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: 'ctx-repo', fullName: 'acme/ctx-repo', clonePath: clone })
      .returning();
    repoId = repo!.id;
  });

  afterAll(async () => {
    await pg?.stop();
    if (clone) await rm(clone, { recursive: true, force: true });
  });

  function appWith(llm = new MockLLMProvider('openai', { structured: APPROVE })) {
    return buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: { embedder: new MockEmbedder(), git: new MockGitClient({ diff: DIFF }), llm: { openai: llm } },
    });
  }

  async function createAgent(app: Awaited<ReturnType<typeof appWith>>, name: string) {
    return (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name, provider: 'openai', model: 'gpt-4.1', system_prompt: 'SYS' },
      })
    ).json() as { id: string };
  }

  async function createSkill(app: Awaited<ReturnType<typeof appWith>>, name: string) {
    return (
      await app.inject({
        method: 'POST',
        url: '/skills',
        payload: { name, description: 'd', type: 'rubric', body: `BODY-${name}` },
      })
    ).json() as { id: string; version: number };
  }

  const putAgent = (app: Awaited<ReturnType<typeof appWith>>, id: string, paths: unknown, repo = repoId) =>
    app.inject({ method: 'PUT', url: `/agents/${id}/context?repo_id=${repo}`, payload: { paths } });
  const putSkill = (app: Awaited<ReturnType<typeof appWith>>, id: string, paths: unknown, repo = repoId) =>
    app.inject({ method: 'PUT', url: `/skills/${id}/context?repo_id=${repo}`, payload: { paths } });

  it('lists docs with categories, tokens, used-by (direct + enabled skill) and missing attachments', async () => {
    const app = await appWith();
    const direct = await createAgent(app, 'Ctx Direct');
    const viaSkill = await createAgent(app, 'Ctx Via Skill');
    const viaOff = await createAgent(app, 'Ctx Via Off');
    const on = await createSkill(app, 'ctx-on');
    const off = await createSkill(app, 'ctx-off');
    await app.inject({ method: 'PUT', url: `/skills/${off.id}`, payload: { enabled: false } });
    await app.inject({ method: 'POST', url: `/agents/${viaSkill.id}/skills`, payload: { skill_ids: [on.id] } });
    await app.inject({ method: 'POST', url: `/agents/${viaOff.id}/skills`, payload: { skill_ids: [off.id] } });

    expect((await putAgent(app, direct.id, ['specs/a.md', 'specs/stale.md'])).statusCode).toBe(200);
    expect((await putSkill(app, on.id, ['specs/a.md'])).statusCode).toBe(200);
    expect((await putSkill(app, off.id, ['docs/b.md'])).statusCode).toBe(200);

    const res = await app.inject({ method: 'GET', url: `/repos/${repoId}/context` });
    expect(res.statusCode).toBe(200);
    const list = res.json();
    expect(list.cloned).toBe(true);
    expect(list.truncated).toBe(false);
    expect(list.docs.map((x: { path: string; category: string }) => [x.path, x.category])).toEqual([
      ['LEARNINGS.md', 'insights'],
      ['docs/b.md', 'docs'],
      ['specs/a.md', 'specs'],
    ]);
    const a = list.docs.find((x: { path: string }) => x.path === 'specs/a.md');
    expect(a.tokens).toBeGreaterThan(0);
    expect(a.used_by_agents).toBe(2);
    expect(a.used_by_agent_names).toEqual(['Ctx Direct', 'Ctx Via Skill']);
    const b = list.docs.find((x: { path: string }) => x.path === 'docs/b.md');
    expect(b.used_by_agents).toBe(0);
    expect(list.total_tokens).toBe(list.docs.reduce((n: number, x: { tokens: number }) => n + x.tokens, 0));
    expect(list.missing).toEqual([
      { path: 'specs/stale.md', owner_kind: 'agent', owner_id: direct.id, owner_name: 'Ctx Direct' },
    ]);

    // clean up so later tests start from no attachments on these owners
    await putAgent(app, direct.id, []);
    await putSkill(app, on.id, []);
    await putSkill(app, off.id, []);
    await app.close();
  });

  it('returns cloned: false for the seed repo (no clone)', async () => {
    const app = await appWith();
    const list = (await app.inject({ method: 'GET', url: `/repos/${seedRepoId}/context` })).json();
    expect(list).toEqual({ cloned: false, docs: [], truncated: false, total_tokens: 0, missing: [] });
    await app.close();
  });

  it('serves one document, 404s when unreadable, 422s on a bad path', async () => {
    const app = await appWith();
    const ok = await app.inject({ method: 'GET', url: `/repos/${repoId}/context/file?path=specs/a.md` });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ path: 'specs/a.md', category: 'specs' });
    expect(ok.json().content).toContain('MUST return 429');
    const gone = await app.inject({ method: 'GET', url: `/repos/${repoId}/context/file?path=specs/nope.md` });
    expect(gone.statusCode).toBe(404);
    const bad = await app.inject({ method: 'GET', url: `/repos/${repoId}/context/file?path=../x.md` });
    expect(bad.statusCode).toBe(422);
    const env = await app.inject({ method: 'GET', url: `/repos/${repoId}/context/file?path=.env` });
    expect(env.statusCode).toBe(422);
    await app.close();
  });

  it('round-trips agent attachments in order with inherited and effective lists', async () => {
    const app = await appWith();
    const agent = await createAgent(app, 'Ctx Round Trip');
    const s1 = await createSkill(app, 'ctx-rt-1');
    const s2 = await createSkill(app, 'ctx-rt-2');
    await app.inject({ method: 'POST', url: `/agents/${agent.id}/skills`, payload: { skill_ids: [s2.id, s1.id] } });
    await putSkill(app, s1.id, ['LEARNINGS.md', 'specs/a.md']);
    await putSkill(app, s2.id, ['docs/b.md']);

    const put = await putAgent(app, agent.id, ['specs/a.md', 'docs/zeta.md']);
    expect(put.statusCode).toBe(200);
    const got = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/context?repo_id=${repoId}` })).json();
    expect(got.repo_id).toBe(repoId);
    expect(got.attached).toEqual(['specs/a.md', 'docs/zeta.md']);
    expect(got.inherited).toEqual([
      { path: 'docs/b.md', skill_id: s2.id, skill_name: 'ctx-rt-2' },
      { path: 'LEARNINGS.md', skill_id: s1.id, skill_name: 'ctx-rt-1' },
      { path: 'specs/a.md', skill_id: s1.id, skill_name: 'ctx-rt-1' },
    ]);
    expect(got.effective).toEqual(['specs/a.md', 'docs/zeta.md', 'docs/b.md', 'LEARNINGS.md']);

    const reordered = (await putAgent(app, agent.id, ['docs/zeta.md', 'specs/a.md'])).json();
    expect(reordered.attached).toEqual(['docs/zeta.md', 'specs/a.md']);

    const skill = (await app.inject({ method: 'GET', url: `/skills/${s1.id}/context?repo_id=${repoId}` })).json();
    expect(skill).toEqual({
      repo_id: repoId,
      attached: ['LEARNINGS.md', 'specs/a.md'],
      inherited: [],
      effective: ['LEARNINGS.md', 'specs/a.md'],
    });
    await app.close();
  });

  it('rejects bad paths and lists over 50 with 422', async () => {
    const app = await appWith();
    const agent = await createAgent(app, 'Ctx Validation');
    for (const p of ['/abs.md', '../up.md', 'a/../b.md', 'nul\0.md', 'x.txt', `${'a'.repeat(510)}.md`, 'C:\\x.md']) {
      expect((await putAgent(app, agent.id, [p])).statusCode, p).toBe(422);
    }
    expect((await putAgent(app, agent.id, ['a.md', 'a.md'])).statusCode).toBe(422);
    const many = Array.from({ length: 51 }, (_, i) => `d/${i}.md`);
    expect((await putAgent(app, agent.id, many)).statusCode).toBe(422);
    expect((await putAgent(app, agent.id, many.slice(0, 50))).statusCode).toBe(200);
    const bad = await app.inject({ method: 'GET', url: `/agents/${agent.id}/context?repo_id=nope` });
    expect(bad.statusCode).toBe(422);
    await app.close();
  });

  it('404s for an agent, skill or repo of another workspace', async () => {
    const db = pg.handle.db;
    const [other] = await db.insert(t.workspaces).values({ name: 'Other' }).returning();
    const [otherRepo] = await db
      .insert(t.repos)
      .values({ workspaceId: other!.id, owner: 'x', name: 'y', fullName: 'x/y', clonePath: clone })
      .returning();
    const [otherAgent] = await db
      .insert(t.agents)
      .values({ workspaceId: other!.id, name: 'Foreign', provider: 'openai', model: 'm', systemPrompt: 's' })
      .returning();
    const [otherSkill] = await db
      .insert(t.skills)
      .values({ workspaceId: other!.id, name: 'f', description: 'd', type: 'rubric', source: 'manual', body: 'b' })
      .returning();

    const app = await appWith();
    const mine = await createAgent(app, 'Ctx Mine');
    const mySkill = await createSkill(app, 'ctx-mine');
    expect((await putAgent(app, otherAgent!.id, ['a.md'])).statusCode).toBe(404);
    expect((await putSkill(app, otherSkill!.id, ['a.md'])).statusCode).toBe(404);
    expect((await putAgent(app, mine.id, ['a.md'], otherRepo!.id)).statusCode).toBe(404);
    expect((await putSkill(app, mySkill.id, ['a.md'], otherRepo!.id)).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/repos/${otherRepo!.id}/context` })).statusCode).toBe(404);
    expect(
      (await app.inject({ method: 'GET', url: `/agents/${otherAgent!.id}/context?repo_id=${repoId}` })).statusCode,
    ).toBe(404);
    await app.close();
  });

  it('repoDocPaths: any agent + enabled skills only, workspace-scoped (PR Brief, AC-19)', async () => {
    const db = pg.handle.db;
    const [ag] = await db
      .insert(t.agents)
      .values({ workspaceId, name: 'Brief Docs Agent', provider: 'openai', model: 'm', systemPrompt: 's' })
      .returning();
    const [on] = await db
      .insert(t.skills)
      .values({ workspaceId, name: 'brief-on', description: 'd', type: 'rubric', source: 'manual', body: 'b' })
      .returning();
    const [off] = await db
      .insert(t.skills)
      .values({ workspaceId, name: 'brief-off', description: 'd', type: 'rubric', source: 'manual', body: 'b', enabled: false })
      .returning();
    const [foreignWs] = await db.insert(t.workspaces).values({ name: 'Brief Foreign' }).returning();
    const [foreign] = await db
      .insert(t.agents)
      .values({ workspaceId: foreignWs!.id, name: 'Foreign', provider: 'openai', model: 'm', systemPrompt: 's' })
      .returning();
    const [own] = await db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: 'brief-docs', fullName: 'acme/brief-docs', clonePath: clone })
      .returning();
    const docsRepoId = own!.id;
    const repo = new DrizzleContextRepository(db);
    await repo.replaceAgentDocs(ag!.id, docsRepoId, ['shared.md', 'agent-only.md']);
    await repo.replaceSkillDocs(on!.id, docsRepoId, ['shared.md', 'skill-only.md']);
    await repo.replaceSkillDocs(off!.id, docsRepoId, ['disabled-only.md']);
    await repo.replaceAgentDocs(foreign!.id, docsRepoId, ['foreign.md']);

    const paths = await repo.repoDocPaths(workspaceId, docsRepoId);
    expect([...new Set(paths)].sort()).toEqual(['agent-only.md', 'shared.md', 'skill-only.md']);

    const app = await appWith();
    const service = app.container.context;
    await writeFile(join(clone, 'shared.md'), '# Shared');
    const built = await service.buildRepoDocs(workspaceId, docsRepoId);
    expect(built.cloned).toBe(true);
    expect(built.docs.map((x) => x.path)).toEqual(['shared.md']);

    await repo.replaceAgentDocs(ag!.id, docsRepoId, []);
    await repo.replaceSkillDocs(on!.id, docsRepoId, []);
    await repo.replaceSkillDocs(off!.id, docsRepoId, []);
    await repo.replaceAgentDocs(foreign!.id, docsRepoId, []);
    await rm(join(clone, 'shared.md'));
    await app.close();
  });

  it('saving skill attachments leaves the skill version and history unchanged', async () => {
    const app = await appWith();
    const skill = await createSkill(app, 'ctx-version');
    const before = await pg.handle.db.select().from(t.skillVersions).where(eq(t.skillVersions.skillId, skill.id));
    expect((await putSkill(app, skill.id, ['specs/a.md'])).statusCode).toBe(200);
    const after = (await app.inject({ method: 'GET', url: `/skills/${skill.id}` })).json();
    expect(after.version).toBe(skill.version);
    const rows = await pg.handle.db.select().from(t.skillVersions).where(eq(t.skillVersions.skillId, skill.id));
    expect(rows).toHaveLength(before.length);
    await app.close();
  });

  it('deleting the agent cascades its attachments', async () => {
    const app = await appWith();
    const agent = await createAgent(app, 'Ctx Cascade');
    await putAgent(app, agent.id, ['specs/a.md']);
    const q = () =>
      pg.handle.db.select().from(t.agentContextDocs).where(eq(t.agentContextDocs.agentId, agent.id));
    expect(await q()).toHaveLength(1);
    expect((await app.inject({ method: 'DELETE', url: `/agents/${agent.id}` })).statusCode).toBe(200);
    expect(await q()).toHaveLength(0);
    await app.close();
  });

  async function runReview(app: Awaited<ReturnType<typeof appWith>>, agentId: string) {
    const [pr] = await pg.handle.db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId,
        number: prNumber++,
        title: 'Sum',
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
    const body = (await app.inject({ method: 'POST', url: `/pulls/${pr!.id}/review`, payload: { agentId } })).json();
    const runId: string = body.runs[0].run_id;
    await waitForPrRuns(pg.handle.db, pr!.id, { expected: 1 });
    const [run] = await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.id, runId));
    // The run is marked done before its final trace is saved: poll for the trace.
    let trace: Trace = { specs_read: [] };
    for (let i = 0; i < 200 && !trace.prompt_assembly; i++) {
      const res = await app.inject({ method: 'GET', url: `/runs/${runId}/trace` });
      if (res.statusCode === 200) trace = res.json();
      if (!trace.prompt_assembly) await new Promise((r) => setTimeout(r, 25));
    }
    if (!trace.prompt_assembly) throw new Error('trace not saved');
    return { run: run!, trace };
  }

  const userMessage = (llm: MockLLMProvider) => {
    const call = llm.calls.find((c) => c.method === 'completeStructured')!;
    const messages = (call.req as { messages: { role: string; content: string }[] }).messages;
    return messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
  };

  it('sends attached + inherited docs as Project context and records the trace', async () => {
    const llm = new MockLLMProvider('openai', { structured: APPROVE });
    const app = await appWith(llm);
    const agent = await createAgent(app, 'Ctx Runner');
    const skill = await createSkill(app, 'ctx-run-skill');
    await app.inject({ method: 'POST', url: `/agents/${agent.id}/skills`, payload: { skill_ids: [skill.id] } });
    await putAgent(app, agent.id, ['docs/b.md', 'specs/gone.md']);
    await putSkill(app, skill.id, ['specs/a.md', 'docs/b.md']);

    const { run, trace } = await runReview(app, agent.id);
    expect(run.status).toBe('done');

    const user = userMessage(llm);
    expect(user).toContain('## Project context');
    expect(user).toContain('<untrusted source="spec-0">');
    expect(user.indexOf('path: docs/b.md')).toBeGreaterThan(-1);
    expect(user.indexOf('path: docs/b.md')).toBeLessThan(user.indexOf('path: specs/a.md'));
    expect(user).toContain('MUST return 429');

    expect(trace.specs_read).toEqual(['docs/b.md', 'specs/a.md']);
    expect(trace.specs_missing).toEqual(['specs/gone.md']);
    expect(trace.prompt_assembly!.specs).toContain('path: specs/a.md');
    expect(trace.prompt_assembly!.specs_tokens).toBeGreaterThan(0);
    await app.close();
  });

  it('omits the block for an agent with no attachments', async () => {
    const llm = new MockLLMProvider('openai', { structured: APPROVE });
    const app = await appWith(llm);
    const agent = await createAgent(app, 'Ctx Plain');
    const { run, trace } = await runReview(app, agent.id);
    expect(run.status).toBe('done');
    expect(userMessage(llm)).not.toContain('## Project context');
    expect(trace.prompt_assembly!.specs ?? null).toBeNull();
    expect(trace.prompt_assembly!.specs_tokens ?? null).toBeNull();
    expect(trace.specs_read).toEqual([]);
    expect(trace.specs_missing).toEqual([]);
    await app.close();
  });
});
