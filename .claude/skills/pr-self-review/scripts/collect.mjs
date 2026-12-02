#!/usr/bin/env node
// Step 1 of pr-self-review: the change set (spec R1).
//
//   node collect.mjs [--base <ref>] [--no-fetch] [--cwd <dir>]
//
// Prints { base, base_source, head, files, deleted_files, binary_files, diff_hash }.
// Excluded paths are filtered out by git pathspecs and again by name before any
// file is opened, so their content is never read.

import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fail, isMain, printJson } from './lib/cli.mjs';
import { isExcluded, loadExcludes, toPathspecs } from './lib/excludes.mjs';
import { git, repoRoot } from './lib/git.mjs';

const DIFF_ARGS = ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '-M', '--src-prefix=a/', '--dst-prefix=b/'];
const STATUS = { A: 'added', M: 'modified', D: 'deleted', R: 'renamed', C: 'added', T: 'modified' };

export function sha256(...parts) {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest('hex');
}

/** Resolves the base commit: explicit ref, else merge-base with origin/main, else with local main. */
export function resolveBase(root, { base, fetch = true } = {}) {
  if (base) {
    const sha = git(root, ['rev-parse', '--verify', `${base}^{commit}`], { allowFail: true });
    if (!sha) throw new Error(`--base ${base} is not a commit`);
    return { sha: sha.trim(), source: 'arg' };
  }
  if (fetch) git(root, ['fetch', '--quiet', 'origin', 'main'], { allowFail: true });
  const remote = git(root, ['merge-base', 'HEAD', 'origin/main'], { allowFail: true });
  if (remote) return { sha: remote.trim(), source: 'origin' };
  const local = git(root, ['merge-base', 'HEAD', 'main'], { allowFail: true });
  if (local) return { sha: local.trim(), source: 'local' };
  throw new Error('Cannot find a base: no origin/main or main. Pass --base <ref>.');
}

function parseNameStatus(out) {
  const tok = out.split('\0');
  const entries = [];
  for (let i = 0; i < tok.length && tok[i]; ) {
    const code = tok[i][0];
    if (code === 'R' || code === 'C') {
      entries.push({ status: STATUS[code], old_path: tok[i + 1], path: tok[i + 2] });
      i += 3;
    } else {
      entries.push({ status: STATUS[code] ?? 'modified', path: tok[i + 1] });
      i += 2;
    }
  }
  return entries;
}

function parseBinary(out) {
  const tok = out.split('\0');
  const binary = new Set();
  for (let i = 0; i < tok.length && tok[i]; ) {
    const parts = tok[i].split('\t');
    let path;
    if (parts[2] === '') { path = tok[i + 2]; i += 3; } else { path = parts[2]; i += 1; }
    if (parts[0] === '-') binary.add(path);
  }
  return binary;
}

/**
 * Changed line ranges in the new version of each file, from `git diff -U0`.
 * A pure deletion (`+c,0`) marks lines c..c+1 as changed, so a finding about
 * removed code (a dropped guard, for example) can still be grounded.
 */
export function parseRanges(out) {
  const ranges = new Map();
  let current = null;
  let inHeader = false;
  for (const line of out.split('\n')) {
    if (line.startsWith('diff --git ')) { inHeader = true; current = null; continue; }
    if (inHeader && line.startsWith('+++ ')) {
      current = line === '+++ /dev/null' ? null : line.slice(6).replace(/\t$/, '');
      if (current && !ranges.has(current)) ranges.set(current, { added: [], changed: [] });
      continue;
    }
    const m = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (m) {
      inHeader = false;
      if (!current) continue;
      const start = Number(m[1]);
      const count = m[2] === undefined ? 1 : Number(m[2]);
      const r = ranges.get(current);
      if (count > 0) {
        r.added.push([start, start + count - 1]);
        r.changed.push([start, start + count - 1]);
      } else {
        r.changed.push([Math.max(start, 1), start + 1]);
      }
    }
  }
  return ranges;
}

function readRegular(root, path) {
  const abs = join(root, path);
  const st = lstatSync(abs, { throwIfNoEntry: false });
  if (!st || !st.isFile()) return null;
  return readFileSync(abs);
}

const isBinaryBuffer = (buf) => buf.subarray(0, 8000).includes(0);
const lineCount = (buf) => {
  if (buf.length === 0) return 0;
  const text = buf.toString('utf8');
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
};
const rangeLength = (ranges) => ranges.reduce((n, [a, b]) => n + (b - a + 1), 0);

export function collect(root, { base, fetch = true } = {}) {
  const excludes = loadExcludes(root);
  const pathspecs = toPathspecs(excludes);
  const { sha: baseSha, source } = resolveBase(root, { base, fetch });
  const head = git(root, ['rev-parse', 'HEAD']).trim();
  const run = (extra, opts) => git(root, [...DIFF_ARGS, ...extra, baseSha, '--', ...pathspecs], opts);

  const entries = parseNameStatus(run(['--name-status', '-z'])).filter((e) => !isExcluded(e.path, excludes));
  const binary = parseBinary(run(['--numstat', '-z']));
  const ranges = parseRanges(run(['-U0']));

  const files = [];
  const deleted = [];
  const binaryFiles = [];
  const binaryHashes = [];

  for (const e of entries) {
    if (e.status === 'deleted') { deleted.push(e.path); continue; }
    const buf = readRegular(root, e.path);
    if (!buf) continue; // submodule, symlink or vanished file
    if (binary.has(e.path)) { binaryFiles.push(e.path); binaryHashes.push([e.path, sha256(buf)]); continue; }
    const r = ranges.get(e.path) ?? { added: [], changed: [] };
    files.push({
      path: e.path,
      status: e.status,
      ...(e.old_path ? { old_path: e.old_path } : {}),
      added_ranges: r.added,
      changed_ranges: r.changed,
      added_lines: rangeLength(r.added),
      content_hash: sha256(buf),
    });
  }

  const untracked = git(root, ['ls-files', '--others', '--exclude-standard', '-z'])
    .split('\0')
    .filter(Boolean)
    .filter((p) => !isExcluded(p, excludes))
    .sort();


  for (const path of untracked) {
    const buf = readRegular(root, path);
    if (!buf) continue;
    if (isBinaryBuffer(buf)) { binaryFiles.push(path); binaryHashes.push([path, sha256(buf)]); continue; }
    const n = lineCount(buf);
    const all = n > 0 ? [[1, n]] : [];
    files.push({
      path,
      status: 'untracked',
      added_ranges: all,
      changed_ranges: all,
      added_lines: n,
      content_hash: sha256(buf),
    });
  }

  const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  files.sort(byPath);
  // The hash covers what the change set contains, not how git stores it: staging,
  // committing or `git add` of an untracked file keeps the same hash.
  const cmp = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  const diffHash = sha256(JSON.stringify({
    base: baseSha,
    files: files.map((f) => [f.path, f.content_hash]),
    binary: binaryHashes.sort(cmp),
    deleted: [...deleted].sort(),
  }));
  return {
    base: baseSha,
    base_source: source,
    head,
    files,
    deleted_files: deleted.sort(),
    binary_files: binaryFiles.sort(),
    diff_hash: diffHash,
  };
}

if (isMain(import.meta.url)) {
  const { values } = parseArgs({
    options: { base: { type: 'string' }, 'no-fetch': { type: 'boolean' }, cwd: { type: 'string' } },
  });
  try {
    printJson(collect(repoRoot(values.cwd), { base: values.base, fetch: !values['no-fetch'] }));
  } catch (err) {
    fail(err.message, 1);
  }
}
