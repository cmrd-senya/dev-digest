import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { commandsFor, evidenceFrom, firstTscError, packagesFor, runPreflight } from './preflight.mjs';

function fakeRoot({ withModules = ['server', 'client'], serverScripts = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'pr-self-review-pre-'));
  for (const pkg of ['server', 'client', 'reviewer-core', 'e2e']) {
    mkdirSync(join(root, pkg), { recursive: true });
    writeFileSync(join(root, pkg, 'package.json'), JSON.stringify({ scripts: pkg === 'server' ? serverScripts : {} }));
    if (withModules.includes(pkg)) mkdirSync(join(root, pkg, 'node_modules'));
  }
  return root;
}

describe('packagesFor', () => {
  test('maps changed paths to packages, including the ones a change can break', () => {
    assert.deepEqual(packagesFor(['client/src/a.tsx', 'docs/x.md']), ['client']);
    assert.deepEqual(packagesFor(['reviewer-core/src/prompt.ts']), ['server', 'reviewer-core']);
    assert.deepEqual(packagesFor(['server/src/vendor/shared/contracts/a.ts']), ['server', 'reviewer-core']);
    assert.deepEqual(packagesFor(['README.md', '.claude/skills/x/SKILL.md']), []);
    assert.deepEqual(packagesFor(['server/specs/x/spec.md', 'client/LEARNINGS.md']), [], 'docs inside a package');
    assert.deepEqual(packagesFor(['server/tsconfig.json']), ['server']);
  });
});

describe('commandsFor', () => {
  test('typecheck always, arch:check only when the script exists, tests on request', () => {
    const root = fakeRoot({ serverScripts: { 'arch:check': 'depcruise src' } });
    try {
      const names = (cmds) => cmds.map((c) => `${c.pkg}:${c.name}`);
      assert.deepEqual(names(commandsFor(root, ['server', 'client'])), ['server:typecheck', 'server:arch:check', 'client:typecheck']);
      assert.deepEqual(names(commandsFor(root, ['e2e'], { withTests: true })), ['e2e:typecheck']);
      assert.deepEqual(names(commandsFor(root, ['client'], { withTests: true })), ['client:typecheck', 'client:tests']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('runPreflight', () => {
  const TSC = 'src/modules/x.ts(12,5): error TS2322: Type \'string\' is not assignable to type \'number\'.\n';

  test('a failing typecheck is a critical pointing at the first tsc error', () => {
    const root = fakeRoot();
    try {
      const run = () => ({ status: 2, stdout: TSC, stderr: '' });
      const { findings, ran } = runPreflight(root, commandsFor(root, ['server']), run);
      assert.equal(findings.length, 1);
      assert.equal(findings[0].severity, 'critical');
      assert.equal(findings[0].skill, 'preflight');
      assert.deepEqual([findings[0].file, findings[0].line], ['server/src/modules/x.ts', 12]);
      assert.match(findings[0].evidence, /TS2322/);
      assert.equal(ran[0].ok, false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('a passing check gives no finding', () => {
    const root = fakeRoot();
    try {
      const { findings, ran } = runPreflight(root, commandsFor(root, ['client']), () => ({ status: 0, stdout: '', stderr: '' }));
      assert.deepEqual(findings, []);
      assert.equal(ran[0].ok, true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('a check that cannot run is a critical, never a pass', () => {
    const root = fakeRoot({ withModules: ['client'] });
    try {
      const enoent = () => ({ error: Object.assign(new Error('spawn pnpm ENOENT'), { code: 'ENOENT' }) });
      const out = runPreflight(root, commandsFor(root, ['server', 'client']), enoent);
      assert.deepEqual(out.findings.map((f) => f.title), [
        'server typecheck could not run: dependencies are not installed',
        'client typecheck could not run: pnpm is not installed',
      ]);
      assert.ok(out.findings.every((f) => f.severity === 'critical'));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('helpers', () => {
  test('firstTscError and evidenceFrom', () => {
    assert.equal(firstTscError('client', 'all good'), null);
    assert.deepEqual(firstTscError('client', './src/a.tsx(3,1): error TS1005: x'), { file: 'client/src/a.tsx', line: 3 });
    assert.equal(evidenceFrom('noise\nsrc/a.ts(1,1): error TS1: bad\nmore noise'), 'src/a.ts(1,1): error TS1: bad');
  });
});
