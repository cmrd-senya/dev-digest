import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { matchesAny } from './glob.mjs';

// Paths that are never read and never sent to a model (spec §2, "Excluded paths").
// `~/.devdigest/**` is outside the repo, so git never lists it. No `{a,b}` braces here:
// these globs are also git pathspecs, and git does not expand braces.
export const BASE_EXCLUDES = [
  'server/clones/**',
  '**/.env*',
  '**/secrets.json',
  '**/settings.local.json',
  '**/*.pem',
  '**/*.key',
  '**/*.p12',
  '**/*.pfx',
  '**/id_rsa*',
  '**/id_ed25519*',
  '**/id_ecdsa*',
  '**/.npmrc',
  '**/pnpm-lock.yaml',
  '**/package-lock.json',
  'server/src/db/migrations/**',
];

/** Vendored skills are the ones pinned in skills-lock.json; local skills stay reviewable. */
export function vendoredSkillGlobs(root) {
  const lock = join(root, 'skills-lock.json');
  if (!existsSync(lock)) return [];
  const names = Object.keys(JSON.parse(readFileSync(lock, 'utf8')).skills ?? {});
  return names.map((name) => `.claude/skills/${name}/**`);
}

export function loadExcludes(root) {
  return [...BASE_EXCLUDES, ...vendoredSkillGlobs(root)];
}

export function isExcluded(path, excludes) {
  return matchesAny(path, excludes);
}

/** git pathspecs that keep excluded paths out of every git command's output. */
export function toPathspecs(excludes) {
  return ['.', ...excludes.map((g) => `:(glob,exclude)${g}`)];
}
