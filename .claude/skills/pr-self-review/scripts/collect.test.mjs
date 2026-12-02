import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { collect, parseRanges, resolveBase } from './collect.mjs';
import { makeRepo, numbered } from './lib/testing.mjs';

const MARKER = 'SECRET_MARKER_1234';

describe('collect', () => {
  let repo;
  let cs;

  before(() => {
    repo = makeRepo({
      'a.ts': numbered(10),
      'b.ts': numbered(5),
      'c.ts': numbered(5),
      'old.ts': numbered(20),
      'del.ts': 'gone\n',
      'shrink.ts': numbered(10),
      'server/clones/x/y.ts': 'cloned\n',
      'server/src/db/migrations/0001_init.sql': 'create table t();\n',
      'skills-lock.json': JSON.stringify({ version: 1, skills: { vend: {} } }),
      '.claude/skills/vend/SKILL.md': 'vendored\n',
      '.claude/skills/local/SKILL.md': 'local\n',
    });
    repo.run('checkout', '-q', '-b', 'feature');
    repo.write('a.ts', numbered(10, { 3: 'committed change' }));
    repo.commit();
    repo.write('b.ts', numbered(5, { 2: 'staged change' }));
    repo.run('add', 'b.ts');
    repo.write('c.ts', numbered(5, { 4: 'unstaged change' }));
    repo.run('mv', 'old.ts', 'new.ts');
    repo.write('new.ts', numbered(20, { 20: 'renamed and edited' }));
    repo.rm('del.ts');
    repo.write('shrink.ts', numbered(10).replace('line 5\n', ''));
    repo.write('u.ts', 'one\ntwo\nthree\n');
    repo.write('empty.ts', '');
    repo.write('img.bin', Buffer.from([0, 1, 2, 3, 0, 255]));
    repo.write('.env', `KEY=${MARKER}\n`);
    repo.write('server/clones/x/y.ts', `${MARKER}\n`);
    repo.write('server/src/db/migrations/0001_init.sql', `-- ${MARKER}\n`);
    repo.write('.claude/skills/vend/SKILL.md', `${MARKER}\n`);
    repo.write('.claude/skills/local/SKILL.md', 'local edited\n');
    cs = collect(repo.root, { fetch: false });
  });
  after(() => repo.cleanup());

  const file = (p) => cs.files.find((f) => f.path === p);

  test('falls back to local main without origin', () => {
    assert.equal(cs.base_source, 'local');
    assert.equal(cs.base, repo.run('rev-parse', 'main').trim());
  });

  test('includes committed, staged, unstaged and untracked changes', () => {
    assert.deepEqual(file('a.ts').added_ranges, [[3, 3]]);
    assert.deepEqual(file('b.ts').added_ranges, [[2, 2]]);
    assert.deepEqual(file('c.ts').added_ranges, [[4, 4]]);
    assert.equal(file('u.ts').status, 'untracked');
    assert.deepEqual(file('u.ts').added_ranges, [[1, 3]]);
    assert.deepEqual(file('empty.ts').added_ranges, []);
  });

  test('a renamed file keeps its old path and only the edited lines', () => {
    const f = file('new.ts');
    assert.equal(f.status, 'renamed');
    assert.equal(f.old_path, 'old.ts');
    assert.deepEqual(f.added_ranges, [[20, 20]]);
  });

  test('a pure deletion marks the lines around it as changed', () => {
    const f = file('shrink.ts');
    assert.deepEqual(f.added_ranges, []);
    assert.deepEqual(f.changed_ranges, [[4, 5]]);
    assert.equal(f.added_lines, 0);
  });

  test('deleted files are listed but not reviewed; binaries are set aside', () => {
    assert.deepEqual(cs.deleted_files, ['del.ts']);
    assert.equal(file('del.ts'), undefined);
    assert.deepEqual(cs.binary_files, ['img.bin']);
  });

  test('excluded paths are not in the change set and their content never appears', () => {
    for (const p of ['.env', 'server/clones/x/y.ts', 'server/src/db/migrations/0001_init.sql', '.claude/skills/vend/SKILL.md']) {
      assert.equal(file(p), undefined, p);
    }
    assert.ok(file('.claude/skills/local/SKILL.md'), 'a local skill is reviewable');
    assert.ok(!JSON.stringify(cs).includes(MARKER));
  });

  test('the diff hash is stable, changes on any reviewed edit, ignores excluded files', () => {
    assert.equal(collect(repo.root, { fetch: false }).diff_hash, cs.diff_hash);

    repo.write('.env', 'KEY=other\n');
    assert.equal(collect(repo.root, { fetch: false }).diff_hash, cs.diff_hash, '.env is excluded');

    repo.write('u.ts', 'one\ntwo\nthree!\n');
    const h1 = collect(repo.root, { fetch: false }).diff_hash;
    assert.notEqual(h1, cs.diff_hash, 'untracked edit');

    repo.write('c.ts', numbered(5, { 4: 'unstaged change', 5: 'more' }));
    const h2 = collect(repo.root, { fetch: false }).diff_hash;
    assert.notEqual(h2, h1, 'unstaged edit');

    repo.run('add', 'u.ts', 'c.ts');
    assert.equal(collect(repo.root, { fetch: false }).diff_hash, h2, 'staging does not change the hash');
    repo.commit('wip');
    assert.equal(collect(repo.root, { fetch: false }).diff_hash, h2, 'committing does not change the hash');
  });
});

describe('resolveBase', () => {
  test('explicit ref, then origin/main, then local main', () => {
    const repo = makeRepo({ 'a.ts': 'a\n' });
    try {
      const main = repo.run('rev-parse', 'HEAD').trim();
      repo.run('checkout', '-q', '-b', 'feature');
      repo.write('a.ts', 'b\n');
      repo.commit();
      assert.deepEqual(resolveBase(repo.root, { fetch: false }), { sha: main, source: 'local' });
      repo.run('update-ref', 'refs/remotes/origin/main', main);
      assert.deepEqual(resolveBase(repo.root, { fetch: false }), { sha: main, source: 'origin' });
      assert.equal(resolveBase(repo.root, { base: 'HEAD' }).source, 'arg');
      assert.throws(() => resolveBase(repo.root, { base: 'no-such-ref' }), /not a commit/);
    } finally {
      repo.cleanup();
    }
  });
});

describe('parseRanges', () => {
  test('ignores content lines that look like headers', () => {
    const out = [
      'diff --git a/x.ts b/x.ts',
      '--- a/x.ts',
      '+++ b/x.ts',
      '@@ -1,0 +2,2 @@',
      '+++ b/not-a-header',
      '+second',
    ].join('\n');
    assert.deepEqual([...parseRanges(out).keys()], ['x.ts']);
    assert.deepEqual(parseRanges(out).get('x.ts').added, [[2, 3]]);
  });

  test('strips the tab git adds after names with spaces', () => {
    const out = 'diff --git a/a b.ts b/a b.ts\n--- a/a b.ts\t\n+++ b/a b.ts\t\n@@ -1 +1 @@\n+x';
    assert.deepEqual([...parseRanges(out).keys()], ['a b.ts']);
  });
});
