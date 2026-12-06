import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { strToU8, zipSync } from 'fflate';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { waitForPrRuns } from './helpers/runs.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockEmbedder, MockGitClient, MockLLMProvider } from '../src/adapters/mocks.js';
import type { Review } from '@devdigest/shared';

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

/** Skills (docs/features/skills/spec.md): CRUD, versions, counts, linking, prompt. */
d('skills (Testcontainers pg)', () => {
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

  function appWith(llm = new MockLLMProvider('openai', { structured: APPROVE })) {
    return buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: { embedder: new MockEmbedder(), git: new MockGitClient({ diff: DIFF }), llm: { openai: llm } },
    });
  }

  const skillBody = (name: string) => ({
    name,
    description: `Flag ${name}.`,
    type: 'rubric' as const,
    body: `## ${name}\nBODY-${name}`,
  });

  it('seeds the Test Quality Reviewer with three linked skills, idempotently', async () => {
    await seed(pg.handle.db);
    const app = await appWith();
    const agents = (await app.inject({ method: 'GET', url: '/agents' })).json();
    const tq = agents.filter((a: { name: string }) => a.name === 'Test Quality Reviewer');
    expect(tq).toHaveLength(1);
    expect(tq[0].skill_count).toBe(3);
    const links = (await app.inject({ method: 'GET', url: `/agents/${tq[0].id}/skills` })).json();
    const skills = (await app.inject({ method: 'GET', url: '/skills' })).json();
    const names = links.map((l: { skill_id: string }) => skills.find((s: { id: string }) => s.id === l.skill_id).name);
    expect(names).toEqual(['uncovered-branches', 'edge-cases', 'over-mocking']);
    await app.close();
  });

  it('CRUD: create v1, body edit bumps the version, meta edit does not, delete', async () => {
    const app = await appWith();
    const created = await app.inject({ method: 'POST', url: '/skills', payload: skillBody('crud-skill') });
    expect(created.statusCode).toBe(201);
    const skill = created.json();
    expect(skill).toMatchObject({ version: 1, source: 'manual', enabled: true, linked_agents: 0 });

    const meta = (
      await app.inject({ method: 'PUT', url: `/skills/${skill.id}`, payload: { description: 'Flag more.' } })
    ).json();
    expect(meta.version).toBe(1);

    const body = (
      await app.inject({ method: 'PUT', url: `/skills/${skill.id}`, payload: { body: 'new body' } })
    ).json();
    expect(body.version).toBe(2);
    const versions = await pg.handle.db
      .select()
      .from(t.skillVersions)
      .where(eq(t.skillVersions.skillId, skill.id));
    expect(versions.map((v) => v.version).sort()).toEqual([1, 2]);

    expect((await app.inject({ method: 'DELETE', url: `/skills/${skill.id}` })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/skills/${skill.id}` })).statusCode).toBe(404);
    await app.close();
  });

  it('versions: notes, history newest first, restore as a new version (skill-versions spec)', async () => {
    const app = await appWith();
    const skill = (await app.inject({ method: 'POST', url: '/skills', payload: skillBody('ver-skill') })).json();
    const v1Body = skill.body;
    const put = (payload: object) => app.inject({ method: 'PUT', url: `/skills/${skill.id}`, payload });

    expect((await put({ body: 'second', version_note: '  Added Tests dimension  ' })).json().version).toBe(2);
    // a note without a body change is ignored and does not bump
    expect((await put({ description: 'Flag it.', version_note: 'ignored' })).json().version).toBe(2);
    expect((await put({ body: 'third', version_note: '   ' })).json().version).toBe(3);
    expect((await put({ body: 'x', version_note: 'n'.repeat(201) })).statusCode).toBe(422);

    const list = await app.inject({ method: 'GET', url: `/skills/${skill.id}/versions` });
    expect(list.statusCode).toBe(200);
    expect(list.json().map((v: { version: number; note: string | null }) => [v.version, v.note])).toEqual([
      [3, null],
      [2, 'Added Tests dimension'],
      [1, null],
    ]);

    const restored = await app.inject({ method: 'POST', url: `/skills/${skill.id}/versions/1/restore` });
    expect(restored.statusCode).toBe(200);
    expect(restored.json()).toMatchObject({ version: 4, body: v1Body });
    const [v4] = (await app.inject({ method: 'GET', url: `/skills/${skill.id}/versions` })).json();
    expect(v4).toMatchObject({ version: 4, body: v1Body, restored_from: 1, note: null });

    // restoring the body that is already current changes nothing
    const same = await app.inject({ method: 'POST', url: `/skills/${skill.id}/versions/4/restore` });
    expect(same.json().version).toBe(4);

    expect((await app.inject({ method: 'POST', url: `/skills/${skill.id}/versions/99/restore` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `/skills/${skill.id}/versions/0/restore` })).statusCode).toBe(422);
    expect(
      (await app.inject({ method: 'POST', url: `/skills/${skill.id}/versions/99999999999/restore` })).statusCode,
    ).toBe(422);

    // another workspace's skill is invisible
    const [otherWs] = await pg.handle.db.insert(t.workspaces).values({ name: 'other-ver' }).returning();
    const [foreign] = await pg.handle.db
      .insert(t.skills)
      .values({ workspaceId: otherWs!.id, ...skillBody('foreign-ver'), source: 'manual' })
      .returning();
    await pg.handle.db.insert(t.skillVersions).values({ skillId: foreign!.id, version: 1, body: 'b' });
    expect((await app.inject({ method: 'GET', url: `/skills/${foreign!.id}/versions` })).statusCode).toBe(404);
    expect(
      (await app.inject({ method: 'POST', url: `/skills/${foreign!.id}/versions/1/restore` })).statusCode,
    ).toBe(404);
    await app.close();
  });

  it('validates input (422) and enforces limits', async () => {
    const app = await appWith();
    const res = await app.inject({ method: 'POST', url: '/skills', payload: { ...skillBody('x'), name: '' } });
    expect(res.statusCode).toBe(422);
    const long = await app.inject({
      method: 'POST',
      url: '/skills',
      payload: { ...skillBody('x'), body: 'x'.repeat(20_001) },
    });
    expect(long.statusCode).toBe(422);
    await app.close();
  });

  it('counts links on both sides and rejects linking a skill from another workspace', async () => {
    const app = await appWith();
    const a = (await app.inject({ method: 'POST', url: '/skills', payload: skillBody('count-a') })).json();
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: 'Counter', provider: 'openai', model: 'gpt-4.1', system_prompt: 's' },
      })
    ).json();
    await app.inject({ method: 'POST', url: `/agents/${agent.id}/skills`, payload: { skill_ids: [a.id] } });
    expect((await app.inject({ method: 'GET', url: `/skills/${a.id}` })).json().linked_agents).toBe(1);
    expect((await app.inject({ method: 'GET', url: `/agents/${agent.id}` })).json().skill_count).toBe(1);

    const [otherWs] = await pg.handle.db.insert(t.workspaces).values({ name: 'other' }).returning();
    const [foreign] = await pg.handle.db
      .insert(t.skills)
      .values({ workspaceId: otherWs!.id, ...skillBody('foreign'), source: 'manual' })
      .returning();
    const res = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/skills`,
      payload: { skill_ids: [a.id, foreign!.id] },
    });
    expect(res.statusCode).toBe(404);
    // the failed call did not change the links
    expect((await app.inject({ method: 'GET', url: `/agents/${agent.id}` })).json().skill_count).toBe(1);
    await app.close();
  });

  it('import preview parses a zip and persists nothing', async () => {
    const app = await appWith();
    const before = (await app.inject({ method: 'GET', url: '/skills' })).json().length;
    const zip = zipSync({
      'flaky/SKILL.md': strToU8('---\nname: flaky-tests\ndescription: Flag flaky tests.\ntype: rubric\n---\n# F\n\nBody'),
      'flaky/run.sh': strToU8('echo pwned'),
    });
    const res = await app.inject({
      method: 'POST',
      url: '/skills/import/preview',
      payload: { filename: 'flaky.zip', content_base64: Buffer.from(zip).toString('base64') },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: 'flaky-tests', type: 'rubric', ignored_files: ['flaky/run.sh'] });
    expect((await app.inject({ method: 'GET', url: '/skills' })).json().length).toBe(before);

    const bad = await app.inject({
      method: 'POST',
      url: '/skills/import/preview',
      payload: { filename: 'x.exe', content_base64: Buffer.from('MZ').toString('base64') },
    });
    expect(bad.statusCode).toBe(422);
    await app.close();
  });

  it('a review sends enabled linked skills in order in the system message; disabled ones are left out', async () => {
    const llm = new MockLLMProvider('openai', { structured: APPROVE });
    const app = await appWith(llm);
    const s1 = (await app.inject({ method: 'POST', url: '/skills', payload: skillBody('run-first') })).json();
    const s2 = (await app.inject({ method: 'POST', url: '/skills', payload: skillBody('run-off') })).json();
    const s3 = (await app.inject({ method: 'POST', url: '/skills', payload: skillBody('run-second') })).json();
    await app.inject({ method: 'PUT', url: `/skills/${s2.id}`, payload: { enabled: false } });
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: 'Skilled', provider: 'openai', model: 'gpt-4.1', system_prompt: 'AGENT-SYS' },
      })
    ).json();
    await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/skills`,
      payload: { skill_ids: [s3.id, s2.id, s1.id] },
    });

    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name: 'skills-repo', fullName: 'acme/skills-repo' })
      .returning();
    const [pr] = await pg.handle.db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId: repo!.id,
        number: 7,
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
    const body = (
      await app.inject({ method: 'POST', url: `/pulls/${pr!.id}/review`, payload: { agentId: agent.id } })
    ).json();
    const runId: string = body.runs[0].run_id;
    await waitForPrRuns(pg.handle.db, pr!.id, { expected: 1 });
    const [run] = await pg.handle.db
      .select()
      .from(t.agentRuns)
      .where(and(eq(t.agentRuns.id, runId)));
    expect(run!.status).toBe('done');

    const call = llm.calls.find((c) => c.method === 'completeStructured')!;
    const system = (call.req as { messages: { role: string; content: string }[] }).messages[0]!.content;
    expect(system).toContain('BODY-run-second');
    expect(system).toContain('BODY-run-first');
    expect(system.indexOf('BODY-run-second')).toBeLessThan(system.indexOf('BODY-run-first'));
    expect(system).not.toContain('BODY-run-off');

    // The run is marked done before its final trace is saved: poll for the trace.
    let trace: { prompt_assembly?: { skills: string | null; skills_tokens: number } } = {};
    for (let i = 0; i < 200 && !trace.prompt_assembly?.skills; i++) {
      trace = (await app.inject({ method: 'GET', url: `/runs/${runId}/trace` })).json();
      if (!trace.prompt_assembly?.skills) await new Promise((r) => setTimeout(r, 25));
    }
    if (!trace.prompt_assembly) throw new Error('trace not saved');
    expect(trace.prompt_assembly.skills).toContain('### run-second');
    expect(trace.prompt_assembly.skills).not.toContain('run-off');
    expect(trace.prompt_assembly.skills_tokens).toBeGreaterThan(0);
    await app.close();
  });
});
