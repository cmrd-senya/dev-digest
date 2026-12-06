/**
 * Skills seeded for the Test Quality Reviewer (docs/features/skills/spec.md R5).
 * The fourth skill, `flaky-tests`, is NOT seeded: it ships as
 * `docs/features/skills/examples/flaky-tests.md` to be brought in through Import.
 * Editing a body here only affects freshly seeded workspaces.
 */

export interface SeedSkill {
  name: string;
  description: string;
  type: 'rubric' | 'convention' | 'security' | 'custom';
  body: string;
}

export const UNCOVERED_BRANCHES_SKILL: SeedSkill = {
  name: 'uncovered-branches',
  description:
    'Flag every new or changed branch in production code that no test in the diff drives down.',
  type: 'rubric',
  body: `## Procedure
1. List each branch the diff adds or changes in production code: \`if\` / \`else\`,
   \`switch\` cases, ternaries, \`??\` / \`||\` fallbacks, early \`return\` / \`throw\`
   guards, \`catch\` blocks, and optional-chaining short circuits that change the result.
2. For every branch, find a test in the diff whose input makes that branch run.
   Reading the test name is not enough: trace the input values.
3. A branch with no such test is a finding. Cite the production line of the branch.

## Severity
- Error handling, auth, money or data-deletion branch with no test → CRITICAL.
- Any other untested branch → WARNING.

## What to write
Name the branch ("the \`amount <= 0\` guard"), the input that reaches it, and the
test to add (\`it('rejects a zero amount', …)\`).

## Do not flag
- Branches whose only effect is logging.
- Branches already covered by a test outside the diff that the diff shows unchanged.`,
};

export const EDGE_CASES_SKILL: SeedSkill = {
  name: 'edge-cases',
  description:
    'Flag tests that exercise only the happy path and name the boundary inputs they skip.',
  type: 'rubric',
  body: `## Procedure
For every function under test, check whether the tests in the diff include:
- **Empty**: \`[]\`, \`''\`, \`{}\`, a Map with no entries.
- **Absent**: \`null\`, \`undefined\`, a missing optional field.
- **Boundaries**: 0, 1, -1, the limit and limit ± 1, \`Number.MAX_SAFE_INTEGER\`.
- **Text**: whitespace only, Unicode / emoji, very long strings.
- **Time**: midnight, month end, DST change, a time zone other than UTC.
- **Collections**: duplicates, a single element, unsorted input.
- **Async**: a rejected promise, a timeout, two calls racing.

## When to report
Report one finding per function, not one per missing case. List the two or three
cases that matter most for THIS code, picked from what the implementation branches
on or divides, indexes or parses.

## Severity
WARNING by default. CRITICAL only when the missing case corrupts or loses data.

## Do not flag
A test file that already covers the boundary cases with \`it.each\` / a table.`,
};

export const OVER_MOCKING_SKILL: SeedSkill = {
  name: 'over-mocking',
  description:
    'Flag tests that mock the unit under test or so many collaborators that they cannot fail.',
  type: 'convention',
  body: `## Smells
- The test mocks a function of the module it is testing.
- Every collaborator is a \`vi.fn()\` and the only assertions are
  \`toHaveBeenCalled\` / \`toHaveBeenCalledWith\`: the test checks the wiring,
  not the result.
- A pure function (no I/O) is replaced by a mock instead of being called.
- The mock returns a value no real implementation can return (a shape that
  fails the contract's Zod schema).
- \`vi.mock\` of a module the test then never configures.

## Project conventions
- Tests never call a real LLM, GitHub or git remote; use the doubles in
  \`server/src/adapters/mocks.ts\`. Mocking those adapters is expected, not a smell.
- Prefer the real repository against the test Postgres in \`*.it.test.ts\` over
  mocking Drizzle.

## Severity
WARNING when the test cannot fail for the bug it is named after; SUGGESTION otherwise.

## What to write
Say which mock to remove and what to assert instead (the returned value or the
persisted row).`,
};

/** Linked to the Test Quality Reviewer in this order. */
export const TEST_QUALITY_SKILLS: readonly SeedSkill[] = [
  UNCOVERED_BRANCHES_SKILL,
  EDGE_CASES_SKILL,
  OVER_MOCKING_SKILL,
];
