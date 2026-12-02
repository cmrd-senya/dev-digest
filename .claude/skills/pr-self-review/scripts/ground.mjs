#!/usr/bin/env node
// Step 5 of pr-self-review: check reviewer findings against the change set (spec R7).
//
//   node ground.mjs --changeset changeset.json --findings findings.json
//                   [--routing routing.json] [--cwd <dir>]
//
// findings.json: an array of findings (or { findings: [...] }) from all reviewers,
// plus preflight and deterministic findings. Prints { grounded, pre_existing, dropped }.
//
// Model-reported line numbers are not trusted: the evidence is searched in the file,
// and the finding is moved to where the evidence really is.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { sha256 } from './collect.mjs';
import { fail, isMain, printJson, readJson } from './lib/cli.mjs';
import { isExcluded, loadExcludes } from './lib/excludes.mjs';
import { repoRoot } from './lib/git.mjs';
import { DEFAULT_ROUTING, loadRouting } from './route.mjs';

export const SEVERITIES = ['nit', 'minor', 'major', 'critical'];
export const rank = (s) => SEVERITIES.indexOf(s);
const WINDOW = 3;
const MAX_SPAN = 80;
const BYPASS = new Set(['preflight']);

const squash = (s) => String(s ?? '').replace(/\s+/g, '');

export function findingId(f) {
  return sha256(`${f.skill}\0${f.file}\0${String(f.title).trim().toLowerCase()}\0${squash(f.evidence)}`).slice(0, 12);
}

/** Coerces and validates one raw finding; returns [finding, null] or [null, reason]. */
export function normalize(raw) {
  if (!raw || typeof raw !== 'object') return [null, 'not an object'];
  const f = { ...raw };
  for (const k of ['skill', 'file', 'title', 'evidence']) {
    if (typeof f[k] !== 'string' || !f[k].trim()) return [null, `missing ${k}`];
  }
  if (!SEVERITIES.includes(f.severity)) return [null, `bad severity ${f.severity}`];
  f.file = f.file.replace(/^\.?\//, '');
  f.line = Number.parseInt(f.line, 10);
  f.end_line = f.end_line == null ? f.line : Number.parseInt(f.end_line, 10);
  if (!Number.isInteger(f.line) || f.line < 1) return [null, 'bad line'];
  if (!Number.isInteger(f.end_line) || f.end_line < f.line) f.end_line = f.line;
  if (f.end_line - f.line > MAX_SPAN) return [null, `range wider than ${MAX_SPAN} lines`];
  f.skills = [f.skill];
  return [f, null];
}

/**
 * Finds the evidence in the file. Returns { line, end_line } of the match closest to
 * the reported place: inside the reported window first, else the only match in the
 * file. Null when not found or ambiguous.
 */
export function locateEvidence(content, evidence, line, endLine) {
  const needle = squash(evidence);
  if (!needle) return null;
  const lines = content.split('\n');
  let flat = '';
  const lineOf = []; // lineOf[i] = 1-based line of flat[i]
  lines.forEach((l, i) => {
    const s = squash(l);
    flat += s;
    for (let k = 0; k < s.length; k++) lineOf.push(i + 1);
  });
  const hits = [];
  for (let at = flat.indexOf(needle); at !== -1; at = flat.indexOf(needle, at + 1)) {
    hits.push({ line: lineOf[at], end_line: lineOf[at + needle.length - 1] });
  }
  const inWindow = hits.filter((h) => h.end_line >= line - WINDOW && h.line <= endLine + WINDOW);
  if (inWindow.length) {
    return inWindow.reduce((best, h) => (Math.abs(h.line - line) < Math.abs(best.line - line) ? h : best));
  }
  return hits.length === 1 ? hits[0] : null;
}

const overlaps = (a1, b1, ranges) => ranges.some(([a2, b2]) => a1 <= b2 && a2 <= b1);

const words = (t) => new Set(String(t).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));
export function similarTitles(a, b) {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return false;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter) >= 0.5;
}

/** Merges findings on the same lines that describe the same problem; keeps the highest severity. */
export function mergeDuplicates(findings) {
  const out = [];
  for (const f of findings) {
    const twin = out.find((g) =>
      g.file === f.file &&
      f.line <= g.end_line && g.line <= f.end_line &&
      (squash(g.evidence) === squash(f.evidence) || similarTitles(g.title, f.title)));
    if (!twin) { out.push({ ...f, merged_ids: [f.id] }); continue; }
    twin.skills = [...new Set([...twin.skills, ...f.skills])];
    twin.merged_ids.push(f.id);
    if (rank(f.severity) > rank(twin.severity)) {
      Object.assign(twin, { severity: f.severity, title: f.title, why: f.why, fix: f.fix, id: f.id });
    }
  }
  return out;
}

export function ground({ root, changeset, findings, neverCritical = new Set(), readText, excludes }) {
  const read = readText ?? ((p) => {
    try { return readFileSync(join(root, p), 'utf8'); } catch { return null; }
  });
  const ex = excludes ?? loadExcludes(root);
  const changed = new Map(changeset.files.map((f) => [f.path, f]));
  const deleted = new Set(changeset.deleted_files ?? []);
  const grounded = [];
  const preExisting = [];
  const dropped = [];
  const drop = (raw, reason) => dropped.push({ reason, skill: raw?.skill, file: raw?.file, title: raw?.title });

  for (const raw of findings) {
    const [f, err] = normalize(raw);
    if (err) { drop(raw, err); continue; }

    if (BYPASS.has(f.skill) || f.deterministic) {
      f.id = findingId(f);
      grounded.push(f);
      continue;
    }
    if (isExcluded(f.file, ex)) { drop(f, 'excluded path'); continue; }
    if (deleted.has(f.file)) { drop(f, 'file deleted in this change set'); continue; }

    const content = read(f.file);
    if (content == null) { drop(f, 'file not found'); continue; }
    const at = locateEvidence(content, f.evidence, f.line, f.end_line);
    if (!at) { drop(f, 'evidence not found'); continue; }
    if (at.line !== f.line) f.reported_line = f.line;
    f.line = at.line;
    f.end_line = Math.max(at.end_line, at.line);

    if (neverCritical.has(f.skill) && f.severity === 'critical') {
      f.severity = 'major';
      f.capped = true;
    }
    f.id = findingId(f);

    const file = changed.get(f.file);
    if (file && overlaps(f.line, f.end_line, file.changed_ranges)) grounded.push(f);
    else preExisting.push(f);
  }

  const order = (a, b) => a.file.localeCompare(b.file) || a.line - b.line || rank(b.severity) - rank(a.severity);
  return {
    grounded: mergeDuplicates(grounded.sort(order)),
    pre_existing: mergeDuplicates(preExisting.sort(order)),
    dropped,
  };
}

if (isMain(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      changeset: { type: 'string' },
      findings: { type: 'string' },
      routing: { type: 'string' },
      cwd: { type: 'string' },
    },
  });
  if (!values.changeset || !values.findings) fail('usage: ground.mjs --changeset <file> --findings <file|->');
  try {
    const raw = readJson(values.findings);
    const routing = loadRouting(values.routing ?? DEFAULT_ROUTING);
    const neverCritical = new Set(routing.reviews.filter((r) => r.never_critical).map((r) => r.skill));
    printJson(ground({
      root: repoRoot(values.cwd),
      changeset: readJson(values.changeset),
      findings: Array.isArray(raw) ? raw : raw.findings ?? [],
      neverCritical,
    }));
  } catch (err) {
    fail(err.message, 1);
  }
}
