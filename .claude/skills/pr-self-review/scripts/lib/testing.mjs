// Test helper: throwaway git repositories, isolated from the user's git config.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
};

export function makeRepo(files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'pr-self-review-'));
  const run = (...args) => execFileSync('git', args, { cwd: root, env: ENV, encoding: 'utf8' });
  const write = (path, content) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  run('init', '-q', '-b', 'main');
  for (const [p, c] of Object.entries(files)) write(p, c);
  run('add', '-A');
  run('commit', '-q', '-m', 'base', '--allow-empty');
  return {
    root,
    run,
    write,
    rm: (path) => rmSync(join(root, path)),
    commit: (msg = 'change') => { run('add', '-A'); run('commit', '-q', '-m', msg); },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

/** Lines "1\n2\n...n\n" so line numbers are easy to reason about in tests. */
export const numbered = (n, map = {}) =>
  Array.from({ length: n }, (_, i) => map[i + 1] ?? `line ${i + 1}`).join('\n') + '\n';
