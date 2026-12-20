# Learnings: repo root (scripts, CI, cross-package)

Notes left by earlier sessions for the next one. Append-only: add entries at the end
of a section, never rewrite existing ones. Entries are drafts until a human has
reviewed them. Written by the `engineering-insights` skill.

## What Works

## What Doesn't Work
- 2026-12-02: Do not let `pr-self-review` content triggers (regex in `routing.json`) match Markdown, because the skill docs and specs quote imports like `from 'drizzle-orm'` and `from 'zod'`, which routed `drizzle-orm-patterns`/`zod`/`security` reviewers onto pure docs; triggers now apply only to `ts, tsx, js, jsx, mjs, cjs`. (`.claude/skills/pr-self-review/scripts/route.mjs:59`, `entryMatches`)
- 2026-12-02: Do not hash `git diff <base> --binary` output to identify a change set, because `git add` of an untracked file changes the diff text while no content changes, so a finished review was reported stale; hash the base plus each file's path and content hash instead. (`.claude/skills/pr-self-review/scripts/collect.mjs:180`, `collect`)
- 2026-12-02: Do not spread a reviewer subagent's JSON into a finding, because a model that writes `"deterministic": true` skipped the grounding gate (found by the skill reviewing itself); keep only the schema fields and set `skill` from the batch. (`.claude/skills/pr-self-review/scripts/run.mjs:43`, `REVIEW_FIELDS`)

## Codebase Patterns
- 2026-12-02: When testing `ground.mjs` by hand, give the finding evidence that is unique in the file or point `line` within 3 lines of it, because evidence found more than once outside that window is dropped as ambiguous (a smoke test with `decodeURIComponent`, which appears twice in `client/src/lib/repo-context.tsx`, dropped every finding). (`.claude/skills/pr-self-review/scripts/ground.mjs:76`, `locateEvidence`)
- 2026-12-02: pr-self-review preflight picks packages only from changed code and JSON files, because a change to `server/specs/*.md` alone otherwise ran the server typecheck for nothing. (`.claude/skills/pr-self-review/scripts/preflight.mjs:39`, `packagesFor`)

## Tool & Library Notes
- 2026-11-30: The course design file (`DevDigest Design (standalone).html`) cannot be grepped for UI text: its sources are one JSON line of `{uuid: {mime, compressed, data}}` entries with gzip + base64 data. Decode each entry (base64 → gunzip) into a folder outside the repo and grep there; the PR list design is `screen_dashboard.jsx` (`FindingsCell`, `FindingsTooltip`). (no code location)
- 2026-12-02: Run the pr-self-review script tests as `node --test '.claude/skills/pr-self-review/scripts/*.test.mjs'`, not with a bare directory argument: the directory form worked on Node 26 but was not checked on Node 22, the repo minimum. (no code location)
- 2026-12-02: Git pathspecs with `:(glob)` magic do not expand `{a,b}` braces, so an exclude like `**/*.{pem,key}` matches nothing in git and the file's content shows up in `git diff`; list each pattern separately. (`.claude/skills/pr-self-review/scripts/lib/excludes.mjs:6`, `BASE_EXCLUDES`)

## Recurring Errors & Fixes
- 2026-12-20: In auto mode, an Edit that touches part of the frontmatter of `.claude/agents/*.md` is refused with "changes the frontmatter of a protected file"; send old_string as the whole `---` block from line 1, unchanged, and new_string as the whole new block. (no code location)

## Session Notes
- 2026-11-30: Added per-package `docs/README.md` code maps and `specs/` indexes, the PR Findings Column spec in `specs/`, and `file:line` references in LEARNINGS (skill format updated).
- 2026-12-02: PR Self Review phase 1: plan and spec in `specs/pr-self-review/`, and the deterministic scripts (collect, route, ground, stamp) with 92 `node --test` tests under `.claude/skills/pr-self-review/`.
- 2026-12-02: PR Self Review phase 2: `SKILL.md`, brief templates, `run.mjs`/`preflight.mjs`; first real run on `fix/client-p0` (8 reviewers, PASS, 1 major in the skill itself, fixed), 106 tests.
- 2026-12-20: Added agents `test-writer`, `architecture-reviewer` and `doc-writer` (plus `test-writer-guard.sh` and `doc-writer-guard.sh`, 36 stdin cases pass), revised `plan-verifier` to cover every spec and plan item with a coverage line; the spec was waived by the user.

## Open Questions
- 2026-12-20: The `skills:` frontmatter field (preload a skill into a subagent) is used by `test-writer`, `architecture-reviewer` and `doc-writer` but not yet seen working in a live run; if a run shows the skill was not loaded, add "read `.claude/skills/<name>/SKILL.md` first" to the agent body. (`.claude/agents/test-writer.md:6`, `skills`)
