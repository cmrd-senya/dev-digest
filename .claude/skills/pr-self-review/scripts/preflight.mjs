#!/usr/bin/env node
// Step 3 of pr-self-review: cheap deterministic checks of the changed packages (spec R4).
//
//   node preflight.mjs --changeset changeset.json [--with-tests] [--only ui|server|core]
//
// Prints { findings, ran }. Every failure is a `critical` finding with skill "preflight".
// A check that cannot run (no node_modules, no package manager) is a failure too:
// a check that did not run never counts as a pass.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fail, isMain, printJson, readJson } from './lib/cli.mjs';
import { repoRoot } from './lib/git.mjs';
import { filterOnly } from './route.mjs';

const TIMEOUT_MS = 15 * 60 * 1000;
const EVIDENCE_LINES = 20;

export const PACKAGES = {
  server: {
    typecheck: ['pnpm', ['typecheck']],
    tests: ['pnpm', ['exec', 'vitest', 'run', '--exclude', '**/*.it.test.ts']],
    optional: { 'arch:check': ['pnpm', ['arch:check']] },
  },
  client: { typecheck: ['pnpm', ['typecheck']], tests: ['pnpm', ['test']] },
  'reviewer-core': { typecheck: ['npm', ['run', 'typecheck']], tests: ['npm', ['test']] },
  e2e: { typecheck: ['npm', ['run', 'typecheck']] },
};

/**
 * Packages whose checks a change can break. The server compiles reviewer-core's
 * source, and reviewer-core imports the server's vendored shared contracts.
 */
export function packagesFor(paths) {
  const pkgs = new Set();
  for (const p of paths) {
    if (!/\.(?:[cm]?[jt]sx?|json)$/.test(p)) continue; // docs cannot break a typecheck
    const top = p.split('/')[0];
    if (PACKAGES[top]) pkgs.add(top);
    if (top === 'reviewer-core') pkgs.add('server');
    if (p.startsWith('server/src/vendor/shared/')) pkgs.add('reviewer-core');
  }
  return Object.keys(PACKAGES).filter((k) => pkgs.has(k));
}

export function commandsFor(root, pkgs, { withTests = false } = {}) {
  const cmds = [];
  for (const pkg of pkgs) {
    const def = PACKAGES[pkg];
    const scripts = readScripts(root, pkg);
    cmds.push({ pkg, name: 'typecheck', cmd: def.typecheck });
    for (const [name, cmd] of Object.entries(def.optional ?? {})) {
      if (scripts[name]) cmds.push({ pkg, name, cmd });
    }
    if (withTests && def.tests) cmds.push({ pkg, name: 'tests', cmd: def.tests });
  }
  return cmds;
}

function readScripts(root, pkg) {
  try {
    return JSON.parse(readFileSync(join(root, pkg, 'package.json'), 'utf8')).scripts ?? {};
  } catch {
    return {};
  }
}

/** First tsc error as a repo-relative location, so the finding points at real code. */
export function firstTscError(pkg, output) {
  const m = output.match(/^(.+?)\((\d+),\d+\): error (TS\d+): .*$/m);
  return m ? { file: `${pkg}/${m[1].replace(/^\.\//, '')}`, line: Number(m[2]) } : null;
}

export function evidenceFrom(output) {
  const lines = output.split('\n').filter((l) => l.trim());
  const errors = lines.filter((l) => /error|fail|✖|×|FAIL/i.test(l));
  return (errors.length ? errors : lines.slice(-EVIDENCE_LINES)).slice(0, EVIDENCE_LINES).join('\n').slice(0, 3000);
}

const finding = (c, title, evidence, why, fix, loc) => ({
  skill: 'preflight',
  severity: 'critical',
  file: loc?.file ?? `${c.pkg}/package.json`,
  line: loc?.line ?? 1,
  end_line: loc?.line ?? 1,
  title,
  evidence: evidence || '(no output)',
  why,
  fix,
  confidence: 1,
  check: `${c.pkg}:${c.name}`,
});

export function runPreflight(root, commands, run = spawnSync) {
  const findings = [];
  const ran = [];
  for (const c of commands) {
    const [bin, args] = c.cmd;
    const display = `cd ${c.pkg} && ${bin} ${args.join(' ')}`;
    if (!existsSync(join(root, c.pkg, 'node_modules'))) {
      ran.push({ ...c, command: display, ok: false, skipped: 'no node_modules' });
      findings.push(finding(c, `${c.pkg} ${c.name} could not run: dependencies are not installed`,
        `${c.pkg}/node_modules is missing`, 'A check that did not run never counts as a pass.',
        `Run \`cd ${c.pkg} && ${c.pkg === 'reviewer-core' || c.pkg === 'e2e' ? 'npm install' : 'pnpm install'}\`, then review again.`));
      continue;
    }
    const started = Date.now();
    const res = run(bin, args, { cwd: join(root, c.pkg), encoding: 'utf8', timeout: TIMEOUT_MS, env: { ...process.env, CI: '1', FORCE_COLOR: '0' } });
    const ms = Date.now() - started;
    const output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
    if (res.error) {
      const reason = res.error.code === 'ENOENT' ? `${bin} is not installed` : res.error.code === 'ETIMEDOUT' ? 'timed out' : res.error.message;
      ran.push({ ...c, command: display, ok: false, ms, error: reason });
      findings.push(finding(c, `${c.pkg} ${c.name} could not run: ${reason}`, reason,
        'A check that did not run never counts as a pass.', `Fix the environment and run \`${display}\`.`));
      continue;
    }
    const ok = res.status === 0;
    ran.push({ ...c, command: display, ok, ms, status: res.status });
    if (!ok) {
      findings.push(finding(c, `${c.pkg} ${c.name} fails`, evidenceFrom(output),
        `\`${display}\` exits with ${res.status}; code that fails it must not reach a PR.`,
        `Run \`${display}\` and fix the errors.`, c.name === 'typecheck' ? firstTscError(c.pkg, output) : null));
    }
  }
  return { findings, ran: ran.map(({ cmd, ...r }) => r) };
}

if (isMain(import.meta.url)) {
  const { values } = parseArgs({
    options: { changeset: { type: 'string' }, 'with-tests': { type: 'boolean' }, only: { type: 'string' }, cwd: { type: 'string' } },
  });
  if (!values.changeset) fail('usage: preflight.mjs --changeset <file> [--with-tests] [--only ui|server|core]');
  try {
    const root = repoRoot(values.cwd);
    const cs = readJson(values.changeset);
    const paths = filterOnly([...cs.files.map((f) => f.path), ...(cs.deleted_files ?? [])], values.only);
    printJson(runPreflight(root, commandsFor(root, packagesFor(paths), { withTests: values['with-tests'] })));
  } catch (err) {
    fail(err.message, 1);
  }
}
