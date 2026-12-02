import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { collect } from './collect.mjs';
import { makeRepo } from './lib/testing.mjs';
import {
  applyVerifications, buildStamp, computeVerdict, dismiss, pendingVerification, planIncremental,
  readLatest, renderReport, status, statusDescription, writeStamp,
} from './stamp.mjs';

const finding = (over = {}) => ({
  id: 'c1', merged_ids: ['c1'], skill: 'security', skills: ['security'], severity: 'critical',
  file: 'a.ts', line: 3, end_line: 3, title: 'Shell built from input', evidence: 'exec(x)',
  why: 'injection', fix: 'execFile', ...over,
});
const changeset = (over = {}) => ({
  base: 'b'.repeat(40), base_source: 'origin', head: 'h'.repeat(40), diff_hash: 'd'.repeat(64),
  files: [{ path: 'a.ts', content_hash: 'ha' }, { path: 'b.ts', content_hash: 'hb' }],
  deleted_files: [], binary_files: [], ...over,
});
const routeOut = {
  plan: [
    { id: 'security#1', skill: 'security', files: ['a.ts', 'b.ts'] },
    { id: 'zod#1', skill: 'zod', files: ['b.ts'] },
  ],
  unrouted_skills: [], missing_skills: [], uncovered_files: [],
};
const groundOut = (grounded) => ({ grounded, pre_existing: [], dropped: [] });
const build = (grounded, extra = {}) => buildStamp({ changeset: changeset(), routeOut, groundOut: groundOut(grounded), raw: [], ...extra });

describe('verdict', () => {
  test('BLOCK on a critical, PASS without one', () => {
    assert.equal(computeVerdict({ findings: [finding()] }), 'BLOCK');
    assert.equal(computeVerdict({ findings: [finding({ severity: 'major' })] }), 'PASS');
    assert.equal(computeVerdict({ findings: [] }), 'PASS');
  });

  test('a failed reviewer is never a pass', () => {
    assert.equal(computeVerdict({ findings: [], failed_reviewers: [{ id: 'zod#1', reason: 'bad JSON' }] }), 'BLOCK');
  });

  test('a dismissed critical (by any merged id) does not block', () => {
    assert.equal(computeVerdict({ findings: [finding({ merged_ids: ['c1', 'c2'] })], dismissals: [{ id: 'c2' }] }), 'PASS');
  });
});

describe('verification', () => {
  test('a refuted critical drops to major with the reason; a verifier cannot raise', () => {
    const [a, b] = applyVerifications(
      [finding(), finding({ id: 'm1', merged_ids: ['m1'], severity: 'major' })],
      [{ id: 'c1', refuted: true, reason: 'input is a constant' }, { id: 'm1', refuted: false }],
    );
    assert.equal(a.severity, 'major');
    assert.equal(a.refuted_reason, 'input is a constant');
    assert.equal(b.severity, 'major');
  });

  test('preflight and deterministic criticals cannot be refuted', () => {
    const v = [{ id: 'c1', refuted: true }];
    assert.equal(applyVerifications([finding({ skill: 'preflight' })], v)[0].severity, 'critical');
    assert.equal(applyVerifications([finding({ deterministic: true })], v)[0].severity, 'critical');
  });

  test('pending verification lists only criticals without an earlier result', () => {
    const g = groundOut([finding(), finding({ id: 'c2', merged_ids: ['c2'] }), finding({ id: 'p', skill: 'preflight' })]);
    assert.deepEqual(pendingVerification(g, { verifications: [{ id: 'c1', refuted: false }] }).map((f) => f.id), ['c2']);
  });
});

describe('dismiss', () => {
  test('needs a reason and an existing finding; flips the verdict', () => {
    const s = build([finding()]);
    assert.equal(s.verdict, 'BLOCK');
    assert.throws(() => dismiss(s, 'c1', '  '), /reason/);
    assert.throws(() => dismiss(s, 'zzz', 'x'), /No finding/);
    const d = dismiss(s, 'c1', 'false positive: test fixture');
    assert.equal(d.verdict, 'PASS');
    assert.equal(d.counts.dismissed, 1);
    assert.equal(statusDescription(d), '0 critical · 0 major · 1 dismissed');
    assert.throws(() => dismiss(d, 'c1', 'again'), /already dismissed/);
  });
});

describe('buildStamp', () => {
  test('carries verifications and dismissals of findings that still exist', () => {
    const prev = {
      verifications: [{ id: 'c1', refuted: true, reason: 'safe' }, { id: 'old', refuted: false }],
      dismissals: [{ id: 'c2', reason: 'ok' }, { id: 'gone', reason: 'ok' }],
    };
    const s = build([finding(), finding({ id: 'c2', merged_ids: ['c2'], line: 9 })], { prev });
    assert.equal(s.findings[0].severity, 'major');
    assert.deepEqual(s.dismissals.map((d) => d.id), ['c2']);
    assert.equal(s.verdict, 'PASS');
  });

  test('a failed reviewer blocks and its files are not marked reviewed', () => {
    const s = build([], { failed: [{ id: 'zod#1', reason: 'timeout' }] });
    assert.equal(s.verdict, 'BLOCK');
    assert.deepEqual(s.reviewed.map((r) => `${r.skill}:${r.file}`), ['security:a.ts', 'security:b.ts']);
  });

  test('the report lists criticals with why and fix, and the warnings', () => {
    const s = build([finding()]);
    s.unrouted_skills = ['new-skill'];
    const text = renderReport(s);
    assert.match(text, /PR SELF REVIEW: BLOCK/);
    assert.match(text, /CRITICAL \(1\)\n {2}\[c1\] a\.ts:3 {2}Shell built from input/);
    assert.match(text, /fix: execFile/);
    assert.match(text, /skill new-skill is not routed/);
  });
});

describe('planIncremental', () => {
  test('reuses unchanged (skill, file) pairs and their raw findings', () => {
    const prev = {
      reviewed: [
        { skill: 'security', file: 'a.ts', content_hash: 'ha' },
        { skill: 'security', file: 'b.ts', content_hash: 'OLD' },
        { skill: 'zod', file: 'b.ts', content_hash: 'hb' },
      ],
      raw_findings: [
        { skill: 'security', file: 'a.ts', title: 'kept' },
        { skill: 'security', file: 'b.ts', title: 'stale' },
        { skill: 'preflight', file: 'a.ts', title: 'never reused' },
      ],
    };
    const out = planIncremental(prev, routeOut.plan, changeset());
    assert.deepEqual(out.plan.map((b) => [b.id, b.files]), [['security#1', ['b.ts']]]);
    assert.deepEqual(out.reused_raw_findings.map((f) => f.title), ['kept']);
    assert.equal(out.skipped_pairs, 2);
  });

  test('without a previous stamp everything is reviewed', () => {
    assert.equal(planIncremental(null, routeOut.plan, changeset()).plan, routeOut.plan);
  });
});

describe('status against a real repo', () => {
  test('missing → fresh → stale, and fresh again after reverting the edit', () => {
    const repo = makeRepo({ 'a.ts': 'a\n' });
    try {
      repo.run('checkout', '-q', '-b', 'feature');
      repo.write('a.ts', 'changed\n');
      assert.equal(status(repo.root).state, 'missing');

      const cs = collect(repo.root, { fetch: false });
      const s = buildStamp({
        changeset: cs, routeOut: { plan: [] }, groundOut: groundOut([finding({ file: 'a.ts', line: 1 })]), raw: [],
      });
      writeStamp(repo.root, s);
      assert.equal(readLatest(repo.root).diff_hash, cs.diff_hash);
      const fresh = status(repo.root);
      assert.equal(fresh.state, 'fresh');
      assert.equal(fresh.verdict, 'BLOCK');
      assert.deepEqual(fresh.criticals.map((c) => c.id), ['c1']);

      repo.write('a.ts', 'changed again\n');
      assert.equal(status(repo.root).state, 'stale');

      repo.write('a.ts', 'changed\n');
      assert.equal(status(repo.root).state, 'fresh');
    } finally {
      repo.cleanup();
    }
  });
});
