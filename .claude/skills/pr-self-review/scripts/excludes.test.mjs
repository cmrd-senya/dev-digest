import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BASE_EXCLUDES, isExcluded, loadExcludes, toPathspecs } from './lib/excludes.mjs';
import { git } from './lib/git.mjs';
import { makeRepo } from './lib/testing.mjs';
import { collect } from './collect.mjs';

test('exclude globs use no braces, because they are git pathspecs too', () => {
  assert.ok(BASE_EXCLUDES.every((g) => !/[{}]/.test(g)));
});

test('secret-looking files are excluded by name', () => {
  for (const p of ['server/.env', 'a/secrets.json', '.claude/settings.local.json', 'certs/dev.pem', 'k/server.key', 'home/id_rsa.pub', '.npmrc']) {
    assert.ok(isExcluded(p, BASE_EXCLUDES), p);
  }
  assert.ok(!isExcluded('server/src/keys.ts', BASE_EXCLUDES));
});

test('git itself never outputs a tracked excluded file', () => {
  const repo = makeRepo({ 'certs/dev.pem': 'old\n', 'a.ts': 'a\n' });
  try {
    repo.write('certs/dev.pem', 'PRIVATE KEY MARKER\n');
    repo.write('a.ts', 'b\n');
    const out = git(repo.root, ['diff', '-U0', 'HEAD', '--', ...toPathspecs(loadExcludes(repo.root))]);
    assert.ok(out.includes('a.ts'));
    assert.ok(!out.includes('MARKER'), 'the pathspec keeps the excluded content out of git output');
    assert.deepEqual(collect(repo.root, { fetch: false }).files.map((f) => f.path), ['a.ts']);
  } finally {
    repo.cleanup();
  }
});
