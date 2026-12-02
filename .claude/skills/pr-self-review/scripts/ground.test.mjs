import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { findingId, ground, locateEvidence, mergeDuplicates, normalize, similarTitles } from './ground.mjs';
import { BASE_EXCLUDES } from './lib/excludes.mjs';
import { numbered } from './lib/testing.mjs';

// a.ts: lines 10-12 changed. `dup()` appears twice, far apart.
const FILES = {
  'a.ts': numbered(40, {
    10: '  const query = `SELECT * FROM t WHERE id = ${id}`;',
    11: '  await db.execute(query);',
    12: '  return null;',
    20: '  const unchanged = legacy(id);',
    30: '  dup();',
    38: '  dup();',
  }),
  'b.ts': numbered(5, { 2: 'export const old = 1;' }),
};
const changeset = {
  files: [{ path: 'a.ts', changed_ranges: [[10, 12]], added_ranges: [[10, 12]] }],
  deleted_files: ['gone.ts'],
};
const readText = (p) => FILES[p] ?? null;
const run = (findings, opts = {}) =>
  ground({ root: '/nowhere', changeset, findings, readText, excludes: BASE_EXCLUDES, ...opts });

const f = (over = {}) => ({
  skill: 'security',
  severity: 'critical',
  file: 'a.ts',
  line: 10,
  end_line: 10,
  title: 'SQL built from request data',
  evidence: 'SELECT * FROM t WHERE id = ${id}',
  why: 'injection',
  fix: 'use a parameter',
  confidence: 0.9,
  ...over,
});

describe('ground', () => {
  test('a finding on a changed line is grounded and gets a stable id', () => {
    const out = run([f()]);
    assert.equal(out.grounded.length, 1);
    assert.equal(out.grounded[0].id, findingId(f()));
    assert.equal(out.grounded[0].id, findingId(f({ line: 99 })), 'line does not change the id');
  });

  test('a wrong reported line is moved to where the evidence really is', () => {
    const out = run([f({ line: 2, end_line: 2 })]);
    assert.equal(out.grounded.length, 1);
    assert.equal(out.grounded[0].line, 10);
    assert.equal(out.grounded[0].reported_line, 2);
  });

  test('multi-line evidence, whitespace ignored', () => {
    const out = run([f({ evidence: 'const query = `SELECT * FROM t WHERE id = ${id}`;\n await   db.execute(query);', line: 10, end_line: 11 })]);
    assert.deepEqual([out.grounded[0].line, out.grounded[0].end_line], [10, 11]);
  });

  test('a finding on unchanged code goes to pre-existing', () => {
    const out = run([f({ line: 20, end_line: 20, evidence: 'legacy(id)', title: 'legacy call' })]);
    assert.equal(out.grounded.length, 0);
    assert.equal(out.pre_existing.length, 1);
  });

  test('a finding in a file outside the change set is pre-existing', () => {
    const out = run([f({ file: 'b.ts', line: 2, evidence: 'export const old = 1;' })]);
    assert.equal(out.pre_existing.length, 1);
  });

  test('evidence that is not in the file is dropped', () => {
    const out = run([f({ evidence: 'eval(userInput)' })]);
    assert.deepEqual(out.dropped.map((d) => d.reason), ['evidence not found']);
  });

  test('ambiguous evidence far from the reported line is dropped; near it, the closest match wins', () => {
    assert.equal(run([f({ evidence: 'dup();', line: 5, end_line: 5 })]).dropped[0].reason, 'evidence not found');
    assert.equal(run([f({ evidence: 'dup();', line: 37, end_line: 37 })]).pre_existing[0].line, 38);
  });

  test('excluded, deleted and missing files are dropped', () => {
    const out = run([
      f({ file: 'server/.env' }),
      f({ file: 'server/clones/x/a.ts' }),
      f({ file: 'gone.ts' }),
      f({ file: 'nope.ts' }),
    ]);
    assert.deepEqual(out.dropped.map((d) => d.reason),
      ['excluded path', 'excluded path', 'file deleted in this change set', 'file not found']);
  });

  test('invalid findings are dropped with a reason', () => {
    const out = run([f({ severity: 'blocker' }), f({ evidence: '' }), f({ line: 0 }), f({ line: 1, end_line: 200 })]);
    assert.deepEqual(out.dropped.map((d) => d.reason),
      ['bad severity blocker', 'missing evidence', 'bad line', 'range wider than 80 lines']);
  });

  test('a never_critical skill is capped at major', () => {
    const out = run([f({ skill: 'typescript-expert' })], { neverCritical: new Set(['typescript-expert']) });
    assert.equal(out.grounded[0].severity, 'major');
    assert.equal(out.grounded[0].capped, true);
  });

  test('preflight and deterministic findings skip grounding', () => {
    const out = run([
      f({ skill: 'preflight', file: 'server', line: 1, evidence: 'error TS2322', title: 'typecheck failed' }),
      f({ skill: 'project-invariants', deterministic: true, file: 'server/src/db/migrations/0001.sql', evidence: 'x', title: 'Existing migration edited' }),
    ]);
    assert.equal(out.grounded.length, 2);
  });

  test('the same problem from two skills is merged and keeps the highest severity', () => {
    const out = run([
      f({ skill: 'drizzle-orm-patterns', severity: 'major', title: 'Raw SQL built from request data' }),
      f({ skill: 'security', severity: 'critical', title: 'SQL built from request data' }),
    ]);
    assert.equal(out.grounded.length, 1);
    assert.equal(out.grounded[0].severity, 'critical');
    assert.deepEqual(out.grounded[0].skills.sort(), ['drizzle-orm-patterns', 'security']);
    assert.equal(out.grounded[0].merged_ids.length, 2);
  });

  test('different problems on the same line stay separate', () => {
    const out = run([
      f({ title: 'SQL injection' }),
      f({ skill: 'onion-architecture', severity: 'major', title: 'Route talks to db directly', evidence: 'await db.execute(query);', line: 11 }),
    ]);
    assert.equal(out.grounded.length, 2);
  });
});

describe('helpers', () => {
  test('normalize coerces numbers and strips ./', () => {
    const [n] = normalize(f({ file: './a.ts', line: '10', end_line: undefined }));
    assert.deepEqual([n.file, n.line, n.end_line], ['a.ts', 10, 10]);
  });

  test('locateEvidence returns null for an empty needle', () => {
    assert.equal(locateEvidence('a\nb\n', '   ', 1, 1), null);
  });

  test('similarTitles', () => {
    assert.ok(similarTitles('SQL built from request data', 'Raw SQL built from request data'));
    assert.ok(!similarTitles('SQL injection', 'Missing test for helper'));
  });

  test('mergeDuplicates keeps unrelated files apart', () => {
    const a = { ...f(), id: '1', skills: ['security'] };
    const b = { ...f({ file: 'b.ts' }), id: '2', skills: ['security'] };
    assert.equal(mergeDuplicates([a, b]).length, 2);
  });
});
