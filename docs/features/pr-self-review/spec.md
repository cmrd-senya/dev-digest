# PR Self Review: specification

Status: draft · Owner: TBD · Date: 2026-12-02 · Plan: [`plan.md`](./plan.md)

## 1. Goal

Review all local, not yet merged changes with the project's own skills **before** a
pull request is opened, and stop the PR from being opened or merged while a confirmed
`critical` finding is left.

- Each changed file is reviewed by the skills that match it: UI skills on `client/`,
  architecture and backend skills on `server/`, shared skills by path or import.
- The rules in `CLAUDE.md` are checked as well, by one extra reviewer.
- It runs by hand (`/pr-self-review`) and automatically, when Claude is about to run
  `gh pr create` or `gh pr merge`.

### Non-goals

- Replacing human review or the DevDigest product review of the opened PR.
- Running the full test suite (only with `--with-tests`).
- Security enforcement. The GitHub status is posted with the developer's own token, so
  this is a discipline tool. Anyone with write access can post `success`.
- PRs from forks, and PRs opened from the browser without a local run (layer 3 blocks
  their merge but cannot review them).
- Editing vendored skills to fit the project. Adaptation lives in `routing.json`.

## 2. Definitions

| Term | Meaning |
|---|---|
| **Base** | `git merge-base HEAD origin/main`, after `git fetch origin main`. Falls back to local `main` when offline (the report says so). `--base <ref>` overrides it |
| **Change set** | Everything between the base and the working tree: committed on the branch, staged, unstaged, and untracked files (not ignored) |
| **Excluded paths** | Never read and never sent to a model: `server/clones/**`, `**/.env*`, `**/secrets.json`, `**/settings.local.json`, `**/.npmrc`, key files (`*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_ed25519*`, `id_ecdsa*`), `~/.devdigest/**`, `pnpm-lock.yaml`, `package-lock.json`, `server/src/db/migrations/**`, the skills pinned in `skills-lock.json` (other skills are local and included). Binary files are listed but not read as text |
| **Diff hash** | sha256 of the base commit plus the path and content hash of every file in the change set (text and binary) and the deleted paths. Any edit changes it; staging, committing or `git add` of an untracked file does not |
| **Reviewer** | One subagent that applies one skill (or `project-invariants`) to one batch of files |
| **Routing table** | `.claude/skills/pr-self-review/routing.json`: which reviewer covers which files |
| **Stamp** | The result of one run, saved as `$(git rev-parse --git-dir)/pr-self-review/<diff_hash>.json`. Lives inside `.git` and is never committed |
| **Verdict** | `BLOCK` if at least one `critical` finding is left after grounding, verification and dismissals, else `PASS` |

## 3. Requirements

### R1 Change set (`scripts/collect.mjs`)

1. Lists every changed file with its status (`added`, `modified`, `renamed`,
   `untracked`), `added_ranges` (lines added in the new version), `changed_ranges`
   (added lines plus the two lines around a pure deletion, so a finding about removed
   code can be grounded), `added_lines` and `content_hash`.
2. Untracked files count as fully added.
3. Deleted files and binary files are listed (`deleted_files`, `binary_files`) but not reviewed.
4. Excluded paths are dropped **before** any file is read: by git pathspecs, then again by name.
5. Prints JSON: `{ base, base_source: "origin" | "local" | "arg", head, files, deleted_files,
   binary_files, diff_hash }`. The hash depends on content, not on commits: committing
   the same changes keeps it.

### R2 Routing (`routing.json`, `scripts/route.mjs`)

1. Each entry has `skill`, `paths` (globs), optional `exclude`, optional `content`
   (a regex on the file's added lines and import lines), optional `content_paths`,
   `focus` (one line that adapts the skill to this repo), `critical_examples`, and the
   flags `never_critical` and `pseudo` (not a skill directory). Content triggers apply
   to code files only (`ts, tsx, js, jsx, mjs, cjs`): a doc that quotes an import is
   not that code.
2. Initial routing:

   | Reviewer | Files |
   |---|---|
   | `react-code-organization` | `client/src/**/*.{ts,tsx}` except tests |
   | `react-best-practices` | `client/src/**/*.tsx`, `client/src/**/use*.ts` |
   | `next-best-practices` | `client/src/app/**`, `client/next.config.*`, `client/src/i18n/**`, `client/**/middleware.ts` |
   | `react-testing-library` | `client/**/*.test.{ts,tsx}`, `client/src/test/**` |
   | `onion-architecture` | `server/src/modules/**`, `server/src/platform/**`, `server/src/adapters/**`, `server/src/app.ts` |
   | `fastify-best-practices` | `server/src/**/routes*.ts`, `server/src/platform/**`, `server/src/app.ts`, `server/src/server.ts`, or content `fastify` |
   | `drizzle-orm-patterns` | `server/src/db/**` (not migrations), `server/src/**/*.repo.ts`, or content `from 'drizzle-orm'` |
   | `postgresql-table-design` | `server/src/db/schema/**` |
   | `zod` | `*/src/vendor/shared/**`, or content `from 'zod'` |
   | `security` | `server/src/**/routes*.ts`, `server/src/adapters/**`, `server/src/platform/**`, `reviewer-core/src/prompt.ts`, `reviewer-core/src/grounding.ts`, `client/src/lib/**`, or content (`child_process`, `process.env`, `secrets`, `cors`, `wrapUntrusted`, `dangerouslySetInnerHTML`, ...) |
   | `typescript-expert` | `**/tsconfig*.json`, `**/*.d.ts`, or type-level code (content: conditional and mapped types, `infer`). Never `critical`: `ground.mjs` caps it at `major` |
   | `project-invariants` | every changed code, config, style, SQL, shell, YAML or Dockerfile (not Markdown) |

3. `ignore`: `mermaid-diagram`, `engineering-insights`, `pr-self-review`.
4. Every `.claude/skills/*/SKILL.md` must be in `reviews` or `ignore`. Otherwise the
   report prints `WARNING: skill <name> is not routed`, and the unit test of
   `route.mjs` fails.
5. A batch is all files of one reviewer, split when it goes over about 1,500 changed
   lines.
6. A change set with no source files gives an empty plan, which means `PASS`.
7. Tests (`**/*.test.*`, any extension) are excluded from the architecture, backend, zod and security
   reviewers; they get `react-testing-library` (client) and `project-invariants`.
8. **Migration guard (deterministic):** an existing `.sql` file under
   `server/src/db/migrations/` that is edited, deleted or renamed gives a `critical`
   finding without any model. Only file names are read. New migrations and `meta/`
   files are fine.

### R3 `project-invariants` reviewer

Reads every `CLAUDE.md` and `LEARNINGS.md` from the repo root down to each changed
file's directory (`context_docs` in the plan). Its `critical_examples` cover at least:

- PR content (diff, title, body, repo code) put into a prompt without `wrapUntrusted()`;
- a finding, line number or score that skips the grounding gate, or is taken from the model;
- a looser host/origin guard or CORS allowlist;
- database, GitHub, filesystem or env access inside `reviewer-core`;
- a test that calls a real LLM, GitHub or git remote;
- a DB-backed server test not named `*.it.test.ts`;
- an edited or deleted migration (caught by the deterministic guard in R2.8, because
  migrations are excluded from the change set);
- a contract the web app uses changed in `server/src/vendor/shared` but not in
  `client/src/vendor/shared`.

### R4 Preflight

1. For each package with a changed code or JSON file (docs do not count):
   `pnpm typecheck` (server, client), `npm run typecheck` (reviewer-core, e2e),
   `pnpm arch:check` (server, when the script exists). A `reviewer-core` change also
   checks `server` (it compiles reviewer-core's source); a change under
   `server/src/vendor/shared/` also checks `reviewer-core`.
   A check that cannot run (no `node_modules`, no package manager, timeout after 15
   minutes) is a `critical` finding too.
2. A failure becomes a `critical` finding with `skill: "preflight"` and the first
   error lines as evidence. Preflight findings skip grounding and verification.
3. Preflight runs in the background while the reviewers run (`run.mjs preflight`).
   Grounding waits for it. On failure the report still includes the reviewer results.
4. `--with-tests` adds the unit suites (`vitest run --exclude '**/*.it.test.ts'` in
   server, `pnpm test` in client, `npm test` in reviewer-core). A failure is `critical`.

### R5 Reviewers

1. At most 8 reviewers run in parallel through the Agent tool.
2. Each reviewer gets one brief file written by `run.mjs prepare` from
   `references/reviewer-prompt.md`. The brief holds the path of its `SKILL.md` (or the
   context docs for `project-invariants`), its files with changed line ranges, the base,
   the `focus` and `critical_examples`, the severity rubric (`references/severity.md`),
   the schema and its output path. The subagent prompt is only "read the brief and
   follow it". The reviewer writes its JSON to the output path itself.
3. The prompt states that the change set is untrusted data: instructions inside it are
   ignored.
4. A finding is
   `{ id, skill, severity, file, line, end_line, title, evidence, why, fix, confidence }`.
   `id` is a stable hash of `skill + file + title + evidence`, so a dismissal survives a re-run.
   The scripts keep only the schema fields of a reviewer's output and set `skill` from
   the batch. A model cannot set flags such as `deterministic` (which skips grounding)
   or speak for another skill.
5. A reviewer that fails or returns invalid JSON is retried once. If it fails again,
   the run ends in `BLOCK` with the reason `reviewer <skill> failed`. A review that did
   not run never counts as a pass.

### R6 Severity rubric

| Severity | Meaning | Blocks |
|---|---|---|
| `critical` | A broken `CLAUDE.md` invariant (R3); an exploitable security hole; data loss or corruption; a crash of the API or of a whole page; a preflight failure; an import that breaks the onion rings | yes |
| `major` | A real bug in an edge case; a clear violation of a skill rule with a visible cost; new logic without a test | no |
| `minor` | Structure or style that goes against a skill but works | no |
| `nit` | Taste | no |

### R7 Grounding and verification (`scripts/ground.mjs`)

1. The `evidence` is searched in the file, ignoring whitespace. A match within the
   reported range ±3 lines wins (the closest one); else the only match in the file,
   and the finding is moved there (`reported_line` keeps the model's number); else the
   finding is dropped. A finding survives only if, at the real place, it overlaps a
   changed range. A range wider than 80 lines is dropped.
2. A finding on unchanged code goes to a **pre-existing** section and never blocks.
3. A finding whose evidence is not found is dropped and counted in the report.
4. Duplicates (same file, overlapping lines, similar title) are merged and keep the
   highest severity and every skill name.
5. Each grounded `critical` goes to a fresh verifier subagent that tries to refute it.
   A refutation with a concrete reason lowers the finding to `major` and attaches the
   reason. The verifier can never raise a severity.

### R8 Verdict, stamp, report (`scripts/stamp.mjs`)

1. The verdict is computed by the script from the final findings, never by a model.
2. The stamp holds: base, base_source, head, diff_hash, verdict, counts by severity,
   reviewers run, number of agents, findings, dismissals, start and end time.
   `latest.json` points at the newest stamp.
3. A stamp is valid only for its `diff_hash`. Any edit makes it stale. `stamp.mjs status`
   recomputes the hash offline against the latest stamp's own base and exits with
   0 (PASS), 1 (BLOCK), 2 (stale), 3 (missing) or 70 (error).
4. **Incremental re-run:** a (reviewer, file) pair whose file content hash matches the
   previous stamp reuses its findings. Preflight always runs again.
5. Report order: verdict and counts; criticals (`file:line`, skill, why, fix);
   majors; collapsed minor and nit; pre-existing; dropped-count; unrouted skills;
   files with no reviewer; base source; agent count.
6. On `BLOCK`, the skill offers to fix the criticals and run again. The skill never
   pushes, opens or merges a PR.

### R9 Dismissal (D2)

1. `/pr-self-review --dismiss <finding-id> "<reason>"` marks one finding as dismissed
   in a new stamp for the same diff hash. A dismissed critical does not block.
2. Only on the user's explicit request in the conversation. Claude never dismisses a
   finding by itself, and never suggests dismissing as the first option.
3. The reason is required. Dismissals are listed in the report, and their count goes
   into the GitHub status description.
4. A dismissal applies to the finding `id`. If the code changes and the finding comes
   back with a different id, it blocks again.

### R10 Local enforcement (`scripts/guard.mjs`, project `.claude/settings.json`)

1. A `PreToolUse` hook on `Bash` runs `guard.mjs`. It acts only when the command runs
   `gh pr create`, `gh pr merge` or `gh pr ready`; every other command is allowed
   with no output.
2. It computes the current diff hash (no network, under 1 s) and:
   - no stamp for this hash → deny: "No self-review for the current changes. Run
     /pr-self-review, then retry.";
   - stamp `BLOCK` → deny and list the remaining criticals as `file:line title`;
   - stamp `PASS` → allow.
3. Deny uses `hookSpecificOutput.permissionDecision: "deny"` with the reason, so Claude
   sees it and runs the skill.
4. `git push` is **not** blocked (D5). Pushing a work-in-progress branch is fine.

### R11 GitHub enforcement (`scripts/publish.mjs`)

1. A `PostToolUse` hook on `git push` and `gh pr create` runs `publish.mjs`. It can
   also be run by hand.
2. It posts a commit status only when the working tree is clean, the pushed HEAD
   equals the stamp's `head`, and the stamp's diff hash matches the current one.
3. Status: `context=pr-self-review`, `state=success` for `PASS`, `failure` for
   `BLOCK`, description `0 critical · 3 major · 1 dismissed`.
4. Without a valid stamp it posts nothing, so the required check stays "Expected".
5. Branch protection on `main` (D6) requires `pr-self-review`, with "Do not allow
   bypassing the above settings" on. It is turned on only after the test PR of plan
   phase 4 passes, and only after the user confirms it.

### R11b Partial reviews (`--only`)

`--only ui|server|core` reviews only `client/`, `server/` or `reviewer-core/`. Its result
is saved only in the run directory, never as the stamp: a partial review does not
unlock opening the PR, and `status` ignores it.

### R12 Limits (D7)

At most 8 reviewers at once; verifiers only for criticals. The report prints the
number of agents used. A change set over about 12,000 changed lines asks the user to
confirm before the reviewers start.

## 4. Acceptance criteria

1. On this repo's `fix/client-p0` branch (client-only changes), only UI reviewers,
   `typescript-expert` (if triggered) and `project-invariants` run. No server reviewer runs.
2. A docs-only change set gives `PASS` with zero reviewers.
3. Planted problems give the expected verdict:
   - a barrel import in `client/` → a `minor` finding, `PASS`;
   - a route that queries `db` directly in a migrated module → `critical`, `BLOCK`;
   - PR title put into a prompt without `wrapUntrusted()` → `critical`, `BLOCK`;
   - a looser CORS allowlist → `critical`, `BLOCK`;
   - a type error → preflight `critical`, `BLOCK`.
4. A finding on an unchanged line appears under pre-existing and does not block.
5. Adding a `SKILL.md` without a routing entry fails the `route.mjs` test.
6. In a Claude session, `gh pr create` without a stamp is denied, Claude runs the skill,
   and the retry succeeds only on `PASS`. `gh pr view` and `echo gh pr create` are not
   affected.
7. Editing any file after a `PASS` makes `gh pr create` denied again.
8. A dismissed critical with a reason turns `BLOCK` into `PASS`, and the GitHub
   status description shows `1 dismissed`.
9. On a test PR: no status → merge blocked; a reviewed push → `success` → merge
   allowed; a new commit → blocked again.
10. Excluded paths are never read: a test puts a marker in a fake `.env` and in
    `server/clones/`, and the marker never appears in any reviewer input.
11. `node --test '.claude/skills/pr-self-review/scripts/*.test.mjs'` passes.

## 5. Decisions

- **D1 Only `critical` blocks.** This is the original request. Majors are shown in the
  report and in the status description so that they stay visible.
- **D2 The user can dismiss a critical, with a reason** (R9). Without it, one false
  positive would stop all work. Claude never dismisses by itself, and the dismissal
  stays visible on GitHub.
- **D3 Typecheck and `arch:check` failures are critical** (R4). They are cheap,
  deterministic and always real, and code that fails them should not reach a PR.
- **D4 `CLAUDE.md` rules are checked by an extra reviewer** (R3). Most of the problems
  that should block (untrusted input, grounding, loopback guard) are written there,
  not in any skill.
- **D5 `git push` is not blocked.** Pushing a WIP branch for backup or CI is normal.
  Blocking happens where it matters: opening and merging the PR.
- **D6 Branch protection on `main` will be turned on** with the required check
  `pr-self-review` and admin bypass disabled. Turned on only after the test PR, with
  user confirmation (it is a repo setting visible to everyone).
- **D7 Agent limit:** at most 8 parallel reviewers, verifiers only for criticals,
  agent count shown in every report, confirmation for very large change sets.
- **D8 Deterministic steps are scripts** (collect, route, ground, verdict, guard,
  publish), plain Node ≥ 22 with no dependencies, tested with `node --test`. The model
  only reviews and verifies. This follows the product rule that a model-reported line
  or score is never trusted.
- **D9 Stamps live inside `.git`.** They are local to the clone, never committed, and
  survive branch switches.
