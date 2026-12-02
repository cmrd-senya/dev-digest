import { execFileSync } from 'node:child_process';

// Settings that make git output stable regardless of the user's config:
// unquoted paths, no external diff tools, fixed a/ b/ prefixes.
const BASE_ARGS = ['-c', 'core.quotepath=off', '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false'];

export function git(cwd, args, { buffer = false, allowFail = false } = {}) {
  try {
    return execFileSync('git', [...BASE_ARGS, ...args], {
      cwd,
      encoding: buffer ? 'buffer' : 'utf8',
      maxBuffer: 1024 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    if (allowFail) return null;
    const stderr = err.stderr ? err.stderr.toString().trim() : err.message;
    throw new Error(`git ${args.join(' ')} failed: ${stderr}`);
  }
}

export function repoRoot(cwd = process.cwd()) {
  return git(cwd, ['rev-parse', '--show-toplevel']).trim();
}

/** Path of the stamp directory inside the git dir (works in worktrees too). */
export function gitPath(root, name) {
  return git(root, ['rev-parse', '--path-format=absolute', '--git-path', name]).trim();
}
