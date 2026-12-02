#!/usr/bin/env node
// Steps 7-8 of pr-self-review: verdict, stamp and report (spec R8, R9).
//
//   node stamp.mjs incremental --changeset c.json --plan p.json
//       → { plan, reused_raw_findings, skipped_pairs }: what still has to be reviewed
//   node stamp.mjs pending-verification --ground g.json
//       → criticals that have no verifier result from an earlier run
//   node stamp.mjs build --changeset c.json --plan p.json --ground g.json --raw r.json
//       [--verifications v.json] [--failed f.json] [--agents N] [--started-at ISO]
//       → writes the stamp, prints { verdict, path, counts }
//   node stamp.mjs status            → exit 0 PASS, 1 BLOCK, 2 stale, 3 missing, 70 error
//   node stamp.mjs dismiss <id> --reason "<text>"
//   node stamp.mjs report [--hash <diff_hash>]
//
// The verdict is computed here, from the final findings. It is never taken from a model.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { collect } from './collect.mjs';
import { rank, SEVERITIES } from './ground.mjs';
import { fail, isMain, printJson, readJson } from './lib/cli.mjs';
import { gitPath, repoRoot } from './lib/git.mjs';

export const SCHEMA_VERSION = 1;
const pairKey = (skill, file, hash) => `${skill}\0${file}\0${hash}`;

// ---------- storage ----------

export function stampDir(root) {
  return gitPath(root, 'pr-self-review');
}

export function readStamp(root, hash) {
  const p = join(stampDir(root), `${hash}.json`);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
}

export function readLatest(root) {
  const p = join(stampDir(root), 'latest.json');
  if (!existsSync(p)) return null;
  const { diff_hash } = JSON.parse(readFileSync(p, 'utf8'));
  return readStamp(root, diff_hash);
}

export function writeStamp(root, stamp) {
  const dir = stampDir(root);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${stamp.diff_hash}.json`);
  writeFileSync(path, `${JSON.stringify(stamp, null, 2)}\n`);
  writeFileSync(join(dir, 'latest.json'), `${JSON.stringify({ diff_hash: stamp.diff_hash })}\n`);
  return path;
}

// ---------- pure logic ----------

const idsOf = (f) => [f.id, ...(f.merged_ids ?? [])];
export const isDismissed = (f, dismissals) => dismissals.some((d) => idsOf(f).includes(d.id));

/** A refuted critical drops to major. A verifier can never raise a severity. */
export function applyVerifications(findings, verifications) {
  return findings.map((f) => {
    if (f.severity !== 'critical' || f.deterministic || f.skill === 'preflight') return f;
    const v = verifications.find((x) => idsOf(f).includes(x.id));
    if (!v?.refuted) return v ? { ...f, verified: true } : f;
    return { ...f, severity: 'major', refuted_reason: v.reason ?? 'refuted by verifier' };
  });
}

export function countBySeverity(findings, dismissals) {
  const counts = Object.fromEntries(SEVERITIES.map((s) => [s, 0]));
  let dismissed = 0;
  for (const f of findings) {
    if (isDismissed(f, dismissals)) dismissed++;
    else counts[f.severity]++;
  }
  return { ...counts, dismissed };
}

export function computeVerdict({ findings, dismissals = [], failed_reviewers = [] }) {
  if (failed_reviewers.length) return 'BLOCK';
  return findings.some((f) => f.severity === 'critical' && !isDismissed(f, dismissals)) ? 'BLOCK' : 'PASS';
}

/** What still needs a reviewer, given the previous stamp: unchanged (skill, file) pairs are reused. */
export function planIncremental(prev, plan, changeset) {
  if (!prev) return { plan, reused_raw_findings: [], skipped_pairs: 0 };
  const hashes = new Map(changeset.files.map((f) => [f.path, f.content_hash]));
  const done = new Set((prev.reviewed ?? []).map((r) => pairKey(r.skill, r.file, r.content_hash)));
  const reused = new Set();
  const out = [];
  for (const batch of plan) {
    const todo = [];
    for (const file of batch.files) {
      const key = pairKey(batch.skill, file, hashes.get(file));
      if (done.has(key)) reused.add(`${batch.skill}\0${file}`);
      else todo.push(file);
    }
    if (todo.length) out.push({ ...batch, files: todo });
  }
  const reusedRaw = (prev.raw_findings ?? []).filter((f) =>
    !f.deterministic && f.skill !== 'preflight' && reused.has(`${f.skill}\0${String(f.file).replace(/^\.?\//, '')}`));
  return { plan: out, reused_raw_findings: reusedRaw, skipped_pairs: reused.size };
}

export function pendingVerification(groundOut, prev) {
  const known = new Set((prev?.verifications ?? []).map((v) => v.id));
  return groundOut.grounded.filter((f) =>
    f.severity === 'critical' && !f.deterministic && f.skill !== 'preflight' && !idsOf(f).some((id) => known.has(id)));
}

export function buildStamp({ changeset, routeOut, groundOut, raw, verifications = [], failed = [], agents = 0, startedAt, prev, now = new Date() }) {
  // Verifier results and dismissals from the previous run carry over by finding id.
  const allVerifications = [...verifications];
  for (const v of prev?.verifications ?? []) if (!allVerifications.some((x) => x.id === v.id)) allVerifications.push(v);
  const findings = applyVerifications(groundOut.grounded, allVerifications);
  const liveIds = new Set(findings.flatMap(idsOf));
  const dismissals = (prev?.dismissals ?? []).filter((d) => liveIds.has(d.id));

  const failedIds = new Set(failed.map((f) => f.id));
  const hashes = new Map(changeset.files.map((f) => [f.path, f.content_hash]));
  const reviewed = [];
  for (const batch of routeOut.plan) {
    if (failedIds.has(batch.id)) continue;
    for (const file of batch.files) reviewed.push({ skill: batch.skill, file, content_hash: hashes.get(file) });
  }

  const stamp = {
    schema_version: SCHEMA_VERSION,
    base: changeset.base,
    base_source: changeset.base_source,
    head: changeset.head,
    diff_hash: changeset.diff_hash,
    verdict: null,
    counts: null,
    reviewers: routeOut.plan.map((b) => b.id),
    failed_reviewers: failed,
    agents,
    reviewed,
    findings,
    pre_existing: groundOut.pre_existing,
    dropped_count: groundOut.dropped.length,
    raw_findings: raw,
    verifications: allVerifications,
    dismissals,
    unrouted_skills: routeOut.unrouted_skills ?? [],
    missing_skills: routeOut.missing_skills ?? [],
    uncovered_files: routeOut.uncovered_files ?? [],
    deleted_files: changeset.deleted_files ?? [],
    binary_files: changeset.binary_files ?? [],
    started_at: startedAt ?? now.toISOString(),
    finished_at: now.toISOString(),
  };
  return finalize(stamp);
}

export function finalize(stamp) {
  stamp.verdict = computeVerdict(stamp);
  stamp.counts = countBySeverity(stamp.findings, stamp.dismissals);
  return stamp;
}

export function dismiss(stamp, id, reason, now = new Date()) {
  if (!reason || !reason.trim()) throw new Error('A dismissal needs a reason.');
  const f = stamp.findings.find((x) => idsOf(x).includes(id));
  if (!f) throw new Error(`No finding with id ${id} in this review.`);
  if (isDismissed(f, stamp.dismissals)) throw new Error(`Finding ${id} is already dismissed.`);
  return finalize({
    ...stamp,
    dismissals: [...stamp.dismissals, { id: f.id, severity: f.severity, title: f.title, reason: reason.trim(), at: now.toISOString() }],
  });
}

/** fresh | stale | missing, against the latest stamp's own base (offline, no fetch). */
export function status(root) {
  const latest = readLatest(root);
  if (!latest) return { state: 'missing' };
  const { diff_hash } = collect(root, { base: latest.base, fetch: false });
  const stamp = readStamp(root, diff_hash);
  if (!stamp) return { state: 'stale', diff_hash, latest_hash: latest.diff_hash };
  return {
    state: 'fresh',
    diff_hash,
    verdict: stamp.verdict,
    counts: stamp.counts,
    criticals: stamp.findings
      .filter((f) => f.severity === 'critical' && !isDismissed(f, stamp.dismissals))
      .map((f) => ({ id: f.id, file: f.file, line: f.line, title: f.title })),
    failed_reviewers: stamp.failed_reviewers,
  };
}

export function statusDescription(stamp) {
  const c = stamp.counts;
  const parts = [`${c.critical} critical`, `${c.major} major`];
  if (c.dismissed) parts.push(`${c.dismissed} dismissed`);
  return parts.join(' · ');
}

// ---------- report ----------

const loc = (f) => `${f.file}:${f.line}${f.end_line > f.line ? `-${f.end_line}` : ''}`;

export function renderReport(stamp) {
  const out = [];
  const c = stamp.counts;
  out.push(`PR SELF REVIEW: ${stamp.verdict}   ${statusDescription(stamp)} · ${c.minor} minor · ${c.nit} nit`);
  out.push(`base ${stamp.base.slice(0, 8)} (${stamp.base_source}) · head ${stamp.head.slice(0, 8)} · diff ${stamp.diff_hash.slice(0, 12)} · ${stamp.agents} agents`);
  if (stamp.base_source === 'local') out.push('NOTE: origin/main could not be fetched; the base is local main.');
  for (const f of stamp.failed_reviewers) out.push(`FAILED REVIEWER ${f.id}: ${f.reason} (counts as BLOCK)`);

  const live = stamp.findings.filter((f) => !isDismissed(f, stamp.dismissals));
  const section = (title, list, full) => {
    if (!list.length) return;
    out.push('', `${title} (${list.length})`);
    for (const f of list) {
      out.push(`  [${f.id}] ${loc(f)}  ${f.title}  (${f.skills.join(', ')})`);
      if (!full) continue;
      if (f.why) out.push(`      why: ${f.why}`);
      if (f.fix) out.push(`      fix: ${f.fix}`);
      if (f.refuted_reason) out.push(`      lowered from critical: ${f.refuted_reason}`);
    }
  };
  section('CRITICAL', live.filter((f) => f.severity === 'critical'), true);
  section('MAJOR', live.filter((f) => f.severity === 'major'), true);
  section('MINOR / NIT', live.filter((f) => rank(f.severity) < rank('major')), false);
  if (stamp.dismissals.length) {
    out.push('', `DISMISSED (${stamp.dismissals.length})`);
    for (const d of stamp.dismissals) out.push(`  [${d.id}] ${d.severity}: ${d.title}. Reason: ${d.reason}`);
  }
  section('PRE-EXISTING, not blocking', stamp.pre_existing, false);
  if (stamp.dropped_count) out.push('', `Dropped ${stamp.dropped_count} finding(s) whose evidence was not found in the code.`);
  for (const s of stamp.unrouted_skills) out.push(`WARNING: skill ${s} is not routed; add it to routing.json (reviews or ignore).`);
  for (const s of stamp.missing_skills) out.push(`WARNING: routing.json names skill ${s}, but .claude/skills/${s}/SKILL.md does not exist.`);
  if (stamp.uncovered_files.length) {
    const shown = stamp.uncovered_files.slice(0, 5);
    const more = stamp.uncovered_files.length - shown.length;
    out.push('', `Not reviewed by any reviewer (${stamp.uncovered_files.length}): ${shown.join(', ')}${more ? `, and ${more} more` : ''}`);
  }
  if (stamp.deleted_files.length) out.push(`Deleted (listed, not reviewed): ${stamp.deleted_files.join(', ')}`);
  if (stamp.binary_files.length) out.push(`Binary (not reviewed): ${stamp.binary_files.join(', ')}`);
  return out.join('\n');
}

// ---------- CLI ----------

if (isMain(import.meta.url)) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      changeset: { type: 'string' }, plan: { type: 'string' }, ground: { type: 'string' },
      raw: { type: 'string' }, verifications: { type: 'string' }, failed: { type: 'string' },
      agents: { type: 'string' }, 'started-at': { type: 'string' }, reason: { type: 'string' },
      hash: { type: 'string' }, cwd: { type: 'string' },
    },
  });
  const [cmd, arg] = positionals;
  try {
    const root = repoRoot(values.cwd);
    const need = (...keys) => { for (const k of keys) if (!values[k]) fail(`stamp.mjs ${cmd}: --${k} is required`); };
    const asList = (v) => (Array.isArray(v) ? v : v?.findings ?? []);

    if (cmd === 'incremental') {
      need('changeset', 'plan');
      const routeOut = readJson(values.plan);
      printJson(planIncremental(readLatest(root), routeOut.plan, readJson(values.changeset)));
    } else if (cmd === 'pending-verification') {
      need('ground');
      printJson(pendingVerification(readJson(values.ground), readLatest(root)));
    } else if (cmd === 'build') {
      need('changeset', 'plan', 'ground', 'raw');
      const stamp = buildStamp({
        changeset: readJson(values.changeset),
        routeOut: readJson(values.plan),
        groundOut: readJson(values.ground),
        raw: asList(readJson(values.raw)),
        verifications: values.verifications ? readJson(values.verifications) : [],
        failed: values.failed ? readJson(values.failed) : [],
        agents: Number(values.agents ?? 0),
        startedAt: values['started-at'],
        prev: readLatest(root),
      });
      const path = writeStamp(root, stamp);
      printJson({ verdict: stamp.verdict, path, counts: stamp.counts });
    } else if (cmd === 'status') {
      const s = status(root);
      printJson(s);
      process.exit(s.state === 'missing' ? 3 : s.state === 'stale' ? 2 : s.verdict === 'PASS' ? 0 : 1);
    } else if (cmd === 'dismiss') {
      if (!arg) fail('usage: stamp.mjs dismiss <finding-id> --reason "<text>"');
      const s = status(root);
      if (s.state !== 'fresh') fail(`No review for the current changes (${s.state}). Run /pr-self-review first.`, 1);
      const stamp = dismiss(readStamp(root, s.diff_hash), arg, values.reason);
      writeStamp(root, stamp);
      printJson({ verdict: stamp.verdict, counts: stamp.counts });
    } else if (cmd === 'report') {
      const stamp = values.hash ? readStamp(root, values.hash) : readLatest(root);
      if (!stamp) fail('No stamp found. Run /pr-self-review first.', 1);
      process.stdout.write(`${renderReport(stamp)}\n`);
    } else {
      fail('usage: stamp.mjs <incremental|pending-verification|build|status|dismiss|report> ...');
    }
  } catch (err) {
    fail(err.message, 70); // not 1-3: those are status results
  }
}
