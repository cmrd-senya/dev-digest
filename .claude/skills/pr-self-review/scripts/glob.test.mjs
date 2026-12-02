import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchesGlob } from './lib/glob.mjs';

const cases = [
  ['client/src/**/*.{ts,tsx}', 'client/src/a.ts', true],
  ['client/src/**/*.{ts,tsx}', 'client/src/app/[id]/page.tsx', true],
  ['client/src/**/*.{ts,tsx}', 'client/src/a.css', false],
  ['client/src/**/*.{ts,tsx}', 'client/srcx/a.ts', false],
  ['**/*.test.{ts,tsx}', 'a.test.ts', true],
  ['**/*.test.{ts,tsx}', 'x/y/a.test.tsx', true],
  ['**/.env*', '.env', true],
  ['**/.env*', 'server/.env.local', true],
  ['**/.env*', 'server/env.ts', false],
  ['server/clones/**', 'server/clones', true],
  ['server/clones/**', 'server/clones/a/b.ts', true],
  ['server/clones/**', 'server/clonesx/a.ts', false],
  ['*/src/vendor/shared/**', 'server/src/vendor/shared/contracts/a.ts', true],
  ['*/src/vendor/shared/**', 'a/b/src/vendor/shared/x.ts', false],
  ['client/**/middleware.ts', 'client/middleware.ts', true],
  ['client/**/middleware.ts', 'client/src/middleware.ts', true],
  ['server/src/**/routes*.ts', 'server/src/modules/pulls/routes.ts', true],
  ['server/src/**/routes*.ts', 'server/src/modules/pulls/routes.helpers.ts', true],
  ['client/src/**/use*.ts', 'client/src/hooks/useRuns.ts', true],
  ['client/src/**/use*.ts', 'client/src/hooks/user.tsx', false],
  ['a?.ts', 'ab.ts', true],
  ['a?.ts', 'a/.ts', false],
  ['file(1).ts', 'file(1).ts', true],
];

for (const [glob, path, expected] of cases) {
  test(`${glob} ${expected ? 'matches' : 'does not match'} ${path}`, () => {
    assert.equal(matchesGlob(path, glob), expected);
  });
}
