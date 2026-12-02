import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { repoRoot } from './lib/git.mjs';
import { makeRepo } from './lib/testing.mjs';
import {
  buildPlan, checkRoutingCoverage, contextDocs, discoverSkills, loadRouting, migrationFindings, splitBatches,
} from './route.mjs';

const ROOT = repoRoot(dirname(fileURLToPath(import.meta.url)));
const routing = loadRouting();
const skills = discoverSkills(ROOT);

const fileOf = (path, added_lines = 1) => ({
  path, status: 'modified', added_ranges: [[1, added_lines]], changed_ranges: [[1, added_lines]], added_lines,
});

/** Reviewers that cover each path, by path rules only (no file content). */
function reviewersFor(paths, contents = {}) {
  const out = buildPlan({
    root: ROOT,
    changeset: { files: paths.map((p) => fileOf(p)) },
    routing,
    skills,
    readText: (p) => contents[p] ?? '',
  });
  const by = Object.fromEntries(paths.map((p) => [p, []]));
  for (const b of out.plan) for (const f of b.files) by[f].push(b.skill);
  for (const k of Object.keys(by)) by[k].sort();
  return { by, out };
}

describe('routing table against real repo paths', () => {
  const PI = 'project-invariants';
  const expected = {
    'client/src/app/repos/[repoId]/pulls/[number]/_components/FindingsPanel/FindingsPanel.tsx':
      ['next-best-practices', PI, 'react-best-practices', 'react-code-organization'],
    'client/src/app/repos/[repoId]/pulls/[number]/_components/FindingsPanel/FindingsPanel.test.tsx':
      [PI, 'react-testing-library'],
    'client/src/components/diff-viewer/helpers.ts': [PI, 'react-code-organization'],
    'client/src/lib/repo-context.tsx': [PI, 'react-best-practices', 'react-code-organization', 'security'],
    'client/src/test/setup.ts': [PI, 'react-testing-library'],
    'server/src/modules/pulls/routes.ts': ['fastify-best-practices', 'onion-architecture', PI, 'security'],
    'server/src/modules/reviews/repository/run.repo.ts': ['drizzle-orm-patterns', 'onion-architecture', PI],
    'server/src/modules/reviews/run-executor.ts': ['onion-architecture', PI],
    'server/src/db/schema/runs.ts': ['drizzle-orm-patterns', 'postgresql-table-design', PI],
    'server/src/vendor/shared/contracts/trace.ts': [PI, 'zod'],
    'server/src/modules/pulls/findings.test.ts': [PI],
    'server/test/contracts.test.ts': [PI],
    'reviewer-core/src/prompt.ts': [PI, 'security'],
    'reviewer-core/src/review/run.ts': [PI],
    'server/tsconfig.json': [PI, 'typescript-expert'],
    'e2e/run.ts': [PI],
    '.github/workflows/server-unit.yml': [PI],
    'docs/features/pr-self-review/spec.md': [],
    'client/LEARNINGS.md': [],
  };
  const { by } = reviewersFor(Object.keys(expected));
  for (const [path, reviewers] of Object.entries(expected)) {
    test(path, () => assert.deepEqual(by[path], reviewers));
  }
});

describe('content triggers', () => {
  test('match added lines and imports of code files, never docs', () => {
    const paths = [
      'server/src/modules/x/helper.ts',
      'server/specs/onion-architecture/plan.md',
      'client/src/lib/schema.ts',
      'reviewer-core/src/output/types.ts',
    ];
    const { by } = reviewersFor(paths, {
      'server/src/modules/x/helper.ts': "import { eq } from 'drizzle-orm';\n",
      'server/specs/onion-architecture/plan.md': "import { eq } from 'drizzle-orm';\n",
      'client/src/lib/schema.ts': "import { z } from 'zod';\n",
      'reviewer-core/src/output/types.ts': 'export type Unwrap<T> = T extends Promise<infer U> ? U : T;\n',
    });
    assert.ok(by['server/src/modules/x/helper.ts'].includes('drizzle-orm-patterns'));
    assert.deepEqual(by['server/specs/onion-architecture/plan.md'], []);
    assert.ok(by['client/src/lib/schema.ts'].includes('zod'));
    assert.ok(by['reviewer-core/src/output/types.ts'].includes('typescript-expert'));
  });

  test('look at the import lines even when the change is elsewhere in the file', () => {
    const path = 'server/src/modules/x/helper.ts';
    const out = buildPlan({
      root: ROOT,
      changeset: { files: [{ ...fileOf(path), added_ranges: [[3, 3]], changed_ranges: [[3, 3]] }] },
      routing,
      skills,
      readText: () => "import { eq } from 'drizzle-orm';\n\nconst x = 1;\n",
    });
    assert.ok(out.plan.some((b) => b.skill === 'drizzle-orm-patterns'));
  });
});

describe('plan', () => {
  test('a docs-only change set gives an empty plan', () => {
    const { out } = reviewersFor(['README.md', 'docs/a.md']);
    assert.deepEqual(out.plan, []);
    assert.deepEqual(out.uncovered_files, ['README.md', 'docs/a.md']);
  });

  test('project-invariants gets the CLAUDE.md and LEARNINGS.md on the way to each file', () => {
    const { out } = reviewersFor(['client/src/lib/repo-context.tsx']);
    const pi = out.plan.find((b) => b.skill === 'project-invariants');
    assert.deepEqual(pi.context_docs, ['CLAUDE.md', 'LEARNINGS.md', 'client/CLAUDE.md', 'client/LEARNINGS.md']);
    assert.equal(pi.skill_path, null);
    const sec = out.plan.find((b) => b.skill === 'security');
    assert.equal(sec.skill_path, '.claude/skills/security/SKILL.md');
  });

  test('typescript-expert is marked never_critical', () => {
    const { out } = reviewersFor(['server/tsconfig.json']);
    assert.equal(out.plan.find((b) => b.skill === 'typescript-expert').never_critical, true);
  });

  test('batches split by changed lines', () => {
    const files = [fileOf('a', 900), fileOf('b', 500), fileOf('c', 200), fileOf('d', 3000), fileOf('e', 1)];
    assert.deepEqual(splitBatches(files, 1500).map((b) => b.map((f) => f.path)), [['a', 'b'], ['c'], ['d'], ['e']]);
  });

  test('contextDocs walks every directory down to the file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pr-self-review-docs-'));
    try {
      for (const p of ['CLAUDE.md', 'server/CLAUDE.md', 'server/src/modules/repo-intel/LEARNINGS.md']) {
        mkdirSync(dirname(join(dir, p)), { recursive: true });
        writeFileSync(join(dir, p), '');
      }
      assert.deepEqual(contextDocs(dir, ['server/src/modules/repo-intel/x.ts', 'client/a.ts']),
        ['CLAUDE.md', 'server/CLAUDE.md', 'server/src/modules/repo-intel/LEARNINGS.md']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('every skill has a routing decision', () => {
  test('each .claude/skills/*/SKILL.md is in routing.json reviews or ignore', () => {
    const { unrouted_skills, missing_skills } = checkRoutingCoverage(routing, skills);
    assert.deepEqual(unrouted_skills, [], `add these skills to routing.json: ${unrouted_skills.join(', ')}`);
    assert.deepEqual(missing_skills, [], `routing.json names skills that do not exist: ${missing_skills.join(', ')}`);
  });

  test('a new skill without an entry is reported', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pr-self-review-skills-'));
    try {
      for (const name of [...skills, 'brand-new-skill']) {
        mkdirSync(join(dir, '.claude', 'skills', name), { recursive: true });
        writeFileSync(join(dir, '.claude', 'skills', name, 'SKILL.md'), '---\n---\n');
      }
      const found = discoverSkills(dir);
      assert.deepEqual(checkRoutingCoverage(routing, found).unrouted_skills, ['brand-new-skill']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('migration guard', () => {
  test('an edited, deleted or renamed .sql migration is critical; a new one and meta files are not', () => {
    const repo = makeRepo({
      'server/src/db/migrations/0001_a.sql': 'a\n',
      'server/src/db/migrations/0002_b.sql': 'b\n',
      'server/src/db/migrations/0003_c.sql': 'c\n',
      'server/src/db/migrations/meta/_journal.json': '{}\n',
    });
    try {
      const base = repo.run('rev-parse', 'HEAD').trim();
      repo.write('server/src/db/migrations/0001_a.sql', 'edited\n');
      repo.rm('server/src/db/migrations/0002_b.sql');
      repo.write('server/src/db/migrations/0004_d.sql', 'new\n');
      repo.write('server/src/db/migrations/meta/_journal.json', '{"v":2}\n');
      repo.run('add', '-A');
      const f = migrationFindings(repo.root, base);
      assert.deepEqual(f.map((x) => [x.file, x.title]), [
        ['server/src/db/migrations/0001_a.sql', 'Existing migration edited'],
        ['server/src/db/migrations/0002_b.sql', 'Existing migration deleted'],
      ]);
      assert.ok(f.every((x) => x.severity === 'critical' && x.deterministic));
    } finally {
      repo.cleanup();
    }
  });
});
