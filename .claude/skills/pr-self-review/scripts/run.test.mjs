// End-to-end test of one run in a throwaway repo, with the subagents simulated by
// writing their output files. Uses the real routing.json and prompt templates.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { makeRepo, numbered } from './lib/testing.mjs';
import { check, finish, groundRun, prepare, readReview, render } from './run.mjs';
import { status } from './stamp.mjs';

const SKILLS = ['react-code-organization', 'react-best-practices', 'next-best-practices', 'react-testing-library',
  'onion-architecture', 'fastify-best-practices', 'drizzle-orm-patterns', 'postgresql-table-design', 'zod',
  'security', 'typescript-expert', 'mermaid-diagram', 'engineering-insights', 'pr-self-review'];

function repoWithClientChange() {
  const files = { 'CLAUDE.md': '# rules\n', 'client/CLAUDE.md': '# client rules\n', 'client/src/lib/ctx.tsx': numbered(30) };
  for (const s of SKILLS) files[`.claude/skills/${s}/SKILL.md`] = `---\nname: ${s}\n---\n`;
  const repo = makeRepo(files);
  repo.run('checkout', '-q', '-b', 'feature');
  repo.write('client/src/lib/ctx.tsx', numbered(30, { 10: '  return decodeURIComponent(raw);' }));
  return repo;
}

const writeReview = (todoEntry, findings) => writeFileSync(todoEntry.output, JSON.stringify(findings));
const crit = (over = {}) => ({
  severity: 'critical', file: 'client/src/lib/ctx.tsx', line: 10, end_line: 10,
  title: 'Malformed URL crashes the app', evidence: 'return decodeURIComponent(raw);',
  why: 'throws URIError', fix: 'try/catch', confidence: 0.9, ...over,
});

describe('run.mjs end to end', () => {
  test('prepare → reviewers → check → ground → verify → finish', () => {
    const repo = repoWithClientChange();
    try {
      const p = prepare(repo.root, { fetch: false, now: new Date('2026-12-02T10:00:00Z') });
      const ids = p.reviewers.map((r) => r.id).sort();
      assert.deepEqual(ids, ['project-invariants#1', 'react-best-practices#1', 'react-code-organization#1', 'security#1']);
      assert.deepEqual(p.preflight_packages, ['client']);
      assert.equal(p.needs_confirmation, false);

      // Briefs are fully rendered and name the output path and the rules.
      const sec = readFileSync(p.reviewers.find((r) => r.id === 'security#1').brief, 'utf8');
      assert.ok(!/\{\{[A-Z_]+\}\}/.test(sec), 'no placeholder left');
      assert.match(sec, /\.claude\/skills\/security\/SKILL\.md/);
      assert.match(sec, /`client\/src\/lib\/ctx\.tsx` \(modified; changed lines: 10\)/);
      const pi = readFileSync(p.reviewers.find((r) => r.id === 'project-invariants#1').brief, 'utf8');
      assert.match(pi, /- `CLAUDE\.md`\n- `client\/CLAUDE\.md`/);

      const { todo } = JSON.parse(readFileSync(join(p.run, 'todo.json'), 'utf8'));
      const by = Object.fromEntries(todo.map((t) => [t.id, t]));
      // security claims to be another skill: the batch's skill wins. A forged
      // `deterministic` finding with evidence that is not in the file is dropped.
      writeReview(by['security#1'], [crit({ skill: 'onion-architecture' }),
        crit({ deterministic: true, evidence: 'eval(window.name)', title: 'forged' })]);
      writeReview(by['react-best-practices#1'], []);
      writeFileSync(by['react-code-organization#1'].output, 'not json');
      // project-invariants#1 writes nothing.

      const first = check(p.run);
      assert.deepEqual(first.missing.map((m) => m.id).sort(), ['project-invariants#1', 'react-code-organization#1']);
      writeReview(by['react-code-organization#1'], []); // the retry succeeds
      const final = check(p.run, { final: true });
      assert.deepEqual(final.missing.map((m) => m.id), ['project-invariants#1']);

      // No preflight.json yet: ground refuses.
      assert.throws(() => groundRun(repo.root, p.run), /preflight\.json is missing/);
      writeFileSync(join(p.run, 'preflight.json'), JSON.stringify({ findings: [], ran: [] }));

      const g = groundRun(repo.root, p.run);
      assert.equal(g.critical, 1);
      assert.equal(g.verify.length, 1);
      const vbrief = readFileSync(g.verify[0].brief, 'utf8');
      assert.ok(!/\{\{[A-Z_]+\}\}/.test(vbrief));
      assert.match(vbrief, /"skills": \[\n\s+"security"\n\s+\]/);

      writeFileSync(join(p.run, 'verify', `${g.verify[0].id}.json`), JSON.stringify({ id: g.verify[0].id, refuted: false, reason: 'real' }));
      const out = finish(repo.root, p.run);
      assert.equal(out.verdict, 'BLOCK');
      assert.match(out.report, /FAILED REVIEWER project-invariants#1: no output file/);
      assert.match(out.report, /CRITICAL \(1\)/);
      assert.match(out.report, / 7 agents/, '4 reviewers + 2 retries + 1 verifier');
      assert.equal(status(repo.root).state, 'fresh');
    } finally {
      repo.cleanup();
    }
  });

  test('a refuted critical passes; the next run reuses unchanged pairs', () => {
    const repo = repoWithClientChange();
    try {
      const p = prepare(repo.root, { fetch: false, now: new Date('2026-12-02T10:00:00Z') });
      const { todo } = JSON.parse(readFileSync(join(p.run, 'todo.json'), 'utf8'));
      for (const t of todo) writeReview(t, t.id === 'security#1' ? [crit()] : []);
      check(p.run, { final: true });
      writeFileSync(join(p.run, 'preflight.json'), JSON.stringify({ findings: [], ran: [] }));
      const g = groundRun(repo.root, p.run);
      writeFileSync(join(p.run, 'verify', `${g.verify[0].id}.json`),
        JSON.stringify({ refuted: true, reason: 'raw is pre-validated at ctx.tsx:4' }));
      const out = finish(repo.root, p.run);
      assert.equal(out.verdict, 'PASS');
      assert.match(out.report, /lowered from critical: raw is pre-validated/);

      // Nothing changed: the second run has no reviewers and nothing to verify.
      const p2 = prepare(repo.root, { fetch: false, now: new Date('2026-12-02T11:00:00Z') });
      assert.deepEqual(p2.reviewers, []);
      assert.equal(p2.reused_pairs, 4);
      writeFileSync(join(p2.run, 'preflight.json'), JSON.stringify({ findings: [], ran: [] }));
      check(p2.run, { final: true });
      assert.deepEqual(groundRun(repo.root, p2.run).verify, [], 'the earlier verifier result is reused');
      const out2 = finish(repo.root, p2.run);
      assert.equal(out2.verdict, 'PASS');
      assert.match(out2.report, /MAJOR \(1\)/, 'the reused finding is still reported');
    } finally {
      repo.cleanup();
    }
  });

  test('finish blocks on a reviewer with no output even when check --final was skipped', () => {
    const repo = repoWithClientChange();
    try {
      const p = prepare(repo.root, { fetch: false });
      const { todo } = JSON.parse(readFileSync(join(p.run, 'todo.json'), 'utf8'));
      for (const t of todo) if (t.id !== 'project-invariants#1') writeReview(t, []);
      writeFileSync(join(p.run, 'preflight.json'), JSON.stringify({ findings: [], ran: [] }));
      groundRun(repo.root, p.run);
      assert.ok(!existsSync(join(p.run, 'failed.json')));
      const out = finish(repo.root, p.run);
      assert.equal(out.verdict, 'BLOCK');
      assert.match(out.report, /FAILED REVIEWER project-invariants#1: no output file/);
    } finally {
      repo.cleanup();
    }
  });

  test('--only gives a partial review that never becomes the stamp', () => {
    const repo = repoWithClientChange();
    try {
      const p = prepare(repo.root, { fetch: false, only: 'server' });
      assert.deepEqual(p.reviewers, []);
      assert.deepEqual(p.preflight_packages, []);
      check(p.run, { final: true });
      groundRun(repo.root, p.run);
      const out = finish(repo.root, p.run);
      assert.equal(out.partial, true);
      assert.match(out.notes[0], /PARTIAL/);
      assert.ok(existsSync(join(p.run, 'stamp.json')));
      assert.equal(status(repo.root).state, 'missing');
    } finally {
      repo.cleanup();
    }
  });
});

describe('helpers', () => {
  test('render fails on a missing value', () => {
    assert.equal(render('a {{X}} b', { X: 1 }), 'a 1 b');
    assert.throws(() => render('{{Y}}', {}), /Y is missing/);
  });

  test('readReview accepts an array or { findings }, and forces the batch skill', () => {
    const repo = makeRepo({});
    try {
      const p = join(repo.root, 'r.json');
      writeFileSync(p, JSON.stringify({ findings: [{ skill: 'x', title: 't' }] }));
      assert.equal(readReview(p, 'zod')[0][0].skill, 'zod');
      writeFileSync(p, JSON.stringify([{ title: 't', deterministic: true, check: 'x', severity: 'critical' }]));
      assert.deepEqual(readReview(p, 'zod')[0][0], { title: 't', severity: 'critical', skill: 'zod' }, 'non-schema flags are stripped');
      writeFileSync(p, '{"a":1}');
      assert.equal(readReview(p, 'zod')[1], 'output is not a JSON array');
      assert.equal(readReview(join(repo.root, 'none.json'), 'zod')[1], 'no output file');
    } finally {
      repo.cleanup();
    }
  });
});
