#!/usr/bin/env node
// Drives one pr-self-review run. The model only spawns the reviewer and verifier
// subagents; everything else is here.
//
//   node run.mjs prepare [--base <ref>] [--no-fetch] [--only ui|server|core]
//       → creates a run dir, writes one brief per reviewer still to run
//   node run.mjs preflight --run <dir> [--with-tests]     (can run in the background)
//   node run.mjs check --run <dir> [--final]
//       → reviewers whose output is missing or invalid; --final records them as failed
//   node run.mjs ground --run <dir>
//       → grounds all findings, writes one brief per critical to verify
//   node run.mjs finish --run <dir>
//       → builds the stamp and prints the report
//
// Run dir layout (inside .git, never committed):
//   changeset.json route.json todo.json meta.json preflight.json ground.json failed.json
//   briefs/<batch>.md  reviews/<batch>.json  verify/<id>.md  verify/<id>.json

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { collect } from './collect.mjs';
import { ground } from './ground.mjs';
import { fail, isMain, printJson } from './lib/cli.mjs';
import { repoRoot } from './lib/git.mjs';
import { commandsFor, packagesFor, runPreflight } from './preflight.mjs';
import { buildPlan, contextDocs, discoverSkills, filterOnly, loadRouting } from './route.mjs';
import {
  buildStamp, pendingVerification, planIncremental, readLatest, renderReport, stampDir, writeStamp,
} from './stamp.mjs';

const SKILL_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const REFS = join(SKILL_DIR, 'references');
const KEEP_RUNS = 10;
const MAX_PARALLEL = 8;
const CONFIRM_LINES = 12000;

// ---------- small helpers ----------

const readJ = (p) => JSON.parse(readFileSync(p, 'utf8'));
const writeJ = (p, v) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, `${JSON.stringify(v, null, 2)}\n`); };
const REVIEW_FIELDS = ['severity', 'file', 'line', 'end_line', 'title', 'evidence', 'why', 'fix', 'confidence'];
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
const fileId = (batchId) => batchId.replace(/[^A-Za-z0-9_.-]/g, '-');

export function render(template, values) {
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (_, key) => {
    if (!(key in values)) throw new Error(`template value ${key} is missing`);
    return String(values[key]);
  });
}

const template = (name) => readFileSync(join(REFS, name), 'utf8');
const rubric = () => readFileSync(join(REFS, 'severity.md'), 'utf8').trim();

function formatRanges(ranges) {
  if (!ranges.length) return 'no added lines (rename or deletion only)';
  return ranges.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
}

/** How a reviewer or verifier learns its rules: a skill file, or the project docs. */
export function instructionsFor(root, skills, files) {
  const parts = [];
  for (const skill of skills) {
    if (skill === 'project-invariants') {
      const docs = contextDocs(root, files);
      parts.push(`Project rules. Read these files; the rules in them are what you check:\n${docs.map((d) => `- \`${d}\``).join('\n')}`);
    } else {
      parts.push(`Skill \`${skill}\`. Read \`.claude/skills/${skill}/SKILL.md\` first. Open the files it links to only when a changed line needs them.`);
    }
  }
  return parts.join('\n\n');
}

function briefFor(root, run, batch, changeset) {
  const byPath = new Map(changeset.files.map((f) => [f.path, f]));
  const files = batch.files.map((p) => {
    const f = byPath.get(p);
    const what = f.status === 'untracked' ? 'untracked, new in full' : f.status;
    return `- \`${p}\` (${what}; changed lines: ${formatRanges(f.changed_ranges)})`;
  }).join('\n');
  return render(template('reviewer-prompt.md'), {
    BATCH_ID: batch.id,
    ROOT: root,
    INSTRUCTIONS: instructionsFor(root, [batch.skill], batch.files),
    FOCUS: batch.focus,
    CRITICAL_EXAMPLES: batch.critical_examples.length
      ? batch.critical_examples.map((e) => `- ${e}`).join('\n')
      : '- None: findings from these rules are never critical; use `major` at most.',
    BASE: changeset.base,
    FILES: files,
    RUBRIC: rubric(),
    OUTPUT: join(run, 'reviews', `${fileId(batch.id)}.json`),
    SCHEMA: join(REFS, 'finding.schema.json'),
    SKILL: batch.skill,
  });
}

function verifyBriefFor(root, run, f, base) {
  const { id, file, line, end_line, title, evidence, why, fix, severity, skills } = f;
  return render(template('verifier-prompt.md'), {
    ID: id,
    FINDING: JSON.stringify({ id, severity, skills, file, line, end_line, title, evidence, why, fix }, null, 2),
    INSTRUCTIONS: instructionsFor(root, skills, [file]),
    RUBRIC: rubric(),
    FILE: file,
    LINES: end_line > line ? `${line}-${end_line}` : `${line}`,
    BASE: base,
    OUTPUT: join(run, 'verify', `${id}.json`),
  });
}

function pruneRuns(runsDir) {
  if (!existsSync(runsDir)) return;
  const runs = readdirSync(runsDir).sort();
  for (const old of runs.slice(0, Math.max(0, runs.length - KEEP_RUNS))) {
    rmSync(join(runsDir, old), { recursive: true, force: true });
  }
}

// ---------- commands ----------

export function prepare(root, { base, fetch = true, only, now = new Date() } = {}) {
  const changeset = collect(root, { base, fetch });
  const routing = loadRouting();
  const routeOut = buildPlan({ root, changeset, routing, skills: discoverSkills(root), only });
  const prev = only ? null : readLatest(root);
  const inc = planIncremental(prev, routeOut.plan, changeset);

  const runsDir = join(stampDir(root), 'runs');
  const run = join(runsDir, now.toISOString().replace(/[:.]/g, '-'));
  mkdirSync(join(run, 'briefs'), { recursive: true });
  mkdirSync(join(run, 'reviews'), { recursive: true });

  const todo = inc.plan.map((batch) => {
    const brief = join(run, 'briefs', `${fileId(batch.id)}.md`);
    writeFileSync(brief, briefFor(root, run, batch, changeset));
    return { id: batch.id, skill: batch.skill, files: batch.files, brief, output: join(run, 'reviews', `${fileId(batch.id)}.json`) };
  });

  const paths = filterOnly([...changeset.files.map((f) => f.path), ...changeset.deleted_files], only);
  const packages = packagesFor(paths);
  const changedLines = filterOnly(changeset.files, only).reduce((n, f) => n + f.added_lines, 0);
  const meta = { only: only ?? null, started_at: now.toISOString(), packages, retried: [] };

  writeJ(join(run, 'changeset.json'), changeset);
  writeJ(join(run, 'route.json'), routeOut);
  writeJ(join(run, 'todo.json'), { todo, reused_raw_findings: inc.reused_raw_findings });
  writeJ(join(run, 'meta.json'), meta);
  pruneRuns(runsDir);

  return {
    run,
    diff_hash: changeset.diff_hash,
    base: changeset.base,
    base_source: changeset.base_source,
    only: meta.only,
    changed_files: filterOnly(changeset.files, only).length,
    changed_lines: changedLines,
    needs_confirmation: changedLines > CONFIRM_LINES,
    reviewers: todo.map(({ id, brief }) => ({ id, brief })),
    reused_pairs: inc.skipped_pairs,
    preflight_packages: packages,
    max_parallel: MAX_PARALLEL,
    unrouted_skills: routeOut.unrouted_skills,
    missing_skills: routeOut.missing_skills,
  };
}

export function preflight(root, run, { withTests = false } = {}) {
  const meta = readJ(join(run, 'meta.json'));
  const out = runPreflight(root, commandsFor(root, meta.packages, { withTests }));
  writeJ(join(run, 'preflight.json'), out);
  return { ok: out.findings.length === 0, ran: out.ran.map((r) => `${r.command}: ${r.ok ? 'ok' : 'FAILED'}`) };
}

/** Reads one reviewer's output. Returns [findings, null] or [null, reason]. */
export function readReview(path, skill) {
  if (!existsSync(path)) return [null, 'no output file'];
  let parsed;
  try { parsed = JSON.parse(readFileSync(path, 'utf8')); } catch (e) { return [null, `invalid JSON: ${e.message}`]; }
  const list = Array.isArray(parsed) ? parsed : parsed?.findings;
  if (!Array.isArray(list)) return [null, 'output is not a JSON array'];
  if (!list.every((f) => f && typeof f === 'object')) return [null, 'array items are not objects'];
  // Only schema fields are kept. Flags such as `deterministic` would skip grounding, and
  // only the scripts may set them. The skill comes from the batch: a reviewer cannot
  // speak for another skill.
  return [list.map((f) => ({ ...pick(f, REVIEW_FIELDS), skill })), null];
}

export function check(run, { final = false } = {}) {
  const { todo } = readJ(join(run, 'todo.json'));
  const meta = readJ(join(run, 'meta.json'));
  const missing = [];
  for (const t of todo) {
    const [, err] = readReview(t.output, t.skill);
    if (err) missing.push({ id: t.id, brief: t.brief, reason: err, retried: meta.retried.includes(t.id) });
  }
  if (final) {
    writeJ(join(run, 'failed.json'), missing.map(({ id, reason }) => ({ id, reason })));
  } else {
    meta.retried = [...new Set([...meta.retried, ...missing.map((m) => m.id)])];
    writeJ(join(run, 'meta.json'), meta);
  }
  return { missing };
}

function loadFindings(root, run) {
  const { todo, reused_raw_findings } = readJ(join(run, 'todo.json'));
  const routeOut = readJ(join(run, 'route.json'));
  const meta = readJ(join(run, 'meta.json'));
  const raw = [...reused_raw_findings, ...routeOut.deterministic_findings];
  for (const t of todo) {
    const [list] = readReview(t.output, t.skill);
    if (list) raw.push(...list);
  }
  const preflightPath = join(run, 'preflight.json');
  const preflightDone = existsSync(preflightPath);
  if (preflightDone) raw.push(...readJ(preflightPath).findings);
  return { raw, routeOut, meta, preflightMissing: meta.packages.length > 0 && !preflightDone };
}

export function groundRun(root, run) {
  const changeset = readJ(join(run, 'changeset.json'));
  const { raw, meta, preflightMissing } = loadFindings(root, run);
  if (preflightMissing) throw new Error('preflight.json is missing: wait for `run.mjs preflight` to finish first.');
  const routing = loadRouting();
  const neverCritical = new Set(routing.reviews.filter((r) => r.never_critical).map((r) => r.skill));
  const groundOut = ground({ root, changeset, findings: raw, neverCritical });
  writeJ(join(run, 'ground.json'), { ...groundOut, raw });

  const prev = meta.only ? null : readLatest(root);
  const pending = pendingVerification(groundOut, prev);
  mkdirSync(join(run, 'verify'), { recursive: true });
  const verify = pending.map((f) => {
    const brief = join(run, 'verify', `${f.id}.md`);
    writeFileSync(brief, verifyBriefFor(root, run, f, changeset.base));
    return { id: f.id, brief };
  });
  writeJ(join(run, 'pending.json'), verify);
  return {
    grounded: groundOut.grounded.length,
    pre_existing: groundOut.pre_existing.length,
    dropped: groundOut.dropped.length,
    critical: groundOut.grounded.filter((f) => f.severity === 'critical').length,
    verify,
  };
}

export function readVerifications(run) {
  const pending = existsSync(join(run, 'pending.json')) ? readJ(join(run, 'pending.json')) : [];
  const out = [];
  for (const { id } of pending) {
    const p = join(run, 'verify', `${id}.json`);
    if (!existsSync(p)) continue; // no verdict: the critical stays critical
    try {
      const v = readJ(p);
      if (v && typeof v.refuted === 'boolean') {
        out.push({ id, refuted: v.refuted, reason: String(v.reason ?? '').slice(0, 1000) });
      }
    } catch { /* invalid output: the critical stays critical */ }
  }
  return out;
}

export function finish(root, run, { now = new Date() } = {}) {
  if (!existsSync(join(run, 'ground.json'))) throw new Error('ground.json is missing: run `run.mjs ground` first.');
  const changeset = readJ(join(run, 'changeset.json'));
  const routeOut = readJ(join(run, 'route.json'));
  const meta = readJ(join(run, 'meta.json'));
  const groundAll = readJ(join(run, 'ground.json'));
  const verifications = readVerifications(run);
  const pending = existsSync(join(run, 'pending.json')) ? readJ(join(run, 'pending.json')) : [];
  const { todo } = readJ(join(run, 'todo.json'));
  // Failed reviewers are recomputed from the outputs, not read from failed.json: if
  // `check --final` was skipped, a reviewer with no output must still block.
  const failed = [];
  for (const t of todo) {
    const [, reason] = readReview(t.output, t.skill);
    if (reason) failed.push({ id: t.id, reason });
  }
  const agents = todo.length + meta.retried.length + pending.length;

  const stamp = buildStamp({
    changeset,
    routeOut,
    groundOut: groundAll,
    raw: groundAll.raw,
    verifications,
    failed,
    agents,
    startedAt: meta.started_at,
    prev: meta.only ? null : readLatest(root),
    now,
  });
  if (meta.only) stamp.partial = meta.only;

  // A partial review stays in the run dir: it never becomes the stamp that unlocks the PR.
  writeJ(join(run, 'stamp.json'), stamp);
  const path = meta.only ? join(run, 'stamp.json') : writeStamp(root, stamp);

  const current = collect(root, { base: changeset.base, fetch: false }).diff_hash;
  const notes = [];
  if (meta.only) notes.push(`PARTIAL review (--only ${meta.only}): it does not count as a self-review of the whole change.`);
  if (current !== changeset.diff_hash) notes.push('Files changed while the review ran. The result covers the state at the start; run /pr-self-review again.');
  return { verdict: stamp.verdict, partial: Boolean(meta.only), stamp: path, notes, report: renderReport(stamp) };
}

// ---------- CLI ----------

if (isMain(import.meta.url)) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      run: { type: 'string' }, base: { type: 'string' }, 'no-fetch': { type: 'boolean' }, only: { type: 'string' },
      'with-tests': { type: 'boolean' }, final: { type: 'boolean' }, cwd: { type: 'string' },
    },
  });
  const [cmd] = positionals;
  try {
    const root = repoRoot(values.cwd);
    const needRun = () => {
      if (!values.run) fail(`run.mjs ${cmd}: --run <dir> is required`);
      return values.run;
    };
    if (cmd === 'prepare') {
      printJson(prepare(root, { base: values.base, fetch: !values['no-fetch'], only: values.only }));
    } else if (cmd === 'preflight') {
      printJson(preflight(root, needRun(), { withTests: values['with-tests'] }));
    } else if (cmd === 'check') {
      printJson(check(needRun(), { final: values.final }));
    } else if (cmd === 'ground') {
      printJson(groundRun(root, needRun()));
    } else if (cmd === 'finish') {
      const out = finish(root, needRun());
      for (const n of out.notes) process.stdout.write(`NOTE: ${n}\n`);
      process.stdout.write(`${out.report}\n\nstamp: ${relative(root, out.stamp)}\n`);
    } else {
      fail('usage: run.mjs <prepare|preflight|check|ground|finish> ...');
    }
  } catch (err) {
    fail(err.message, 1);
  }
}
