# PR Self Review skill: implementation plan

Status: draft · Owner: TBD · Date: 2026-12-02

A project skill, `pr-self-review`, that reviews **all local, not yet merged changes**
before a pull request is opened. It picks the project skills that match each changed
file (UI skills for `client/`, architecture and backend skills for `server/`, and so
on), runs one reviewer per skill over its files, and **blocks opening and merging the
PR when at least one confirmed `critical` finding is left**.

It runs in two ways:

- **Manually:** `/pr-self-review` (or "self review", "check before PR").
- **Automatically:** a Claude Code hook stops `gh pr create` / `gh pr merge` when the
  current changes have no passing review, and tells Claude to run the skill first.
  A required GitHub status check stops the merge for PRs opened any other way.

Spec: [`spec.md`](./spec.md) (requirements R1–R12, acceptance criteria, decisions).
The spec wins where the two differ.

---

## 1. What exists today (inputs to the design)

- Project skills in `.claude/skills/` (13). Ten are vendored and pinned by
  `skills-lock.json`. `engineering-insights`, `onion-architecture` and
  `react-code-organization` are local.
- `docs/audits/2026-12-02-best-practices/` already ran these skills over the repo by
  area. Its split (client structure, client tests, server API, server DB,
  reviewer-core) is a tested starting point for the routing table.
- There is no project `.claude/settings.json` and there are no git hooks. `main` on
  GitHub is **not protected**. The repo is public and you are an admin, so branch
  protection with a required status check is available.
- `pnpm arch:check` (dependency-cruiser) is planned in
  `server/specs/onion-architecture/` but does not exist yet.

## 2. Architecture

```
/pr-self-review  ──or──  hook denies `gh pr create`
        │
        ▼
1. collect.mjs        diff scope → changed files + hunks + diff hash      (deterministic)
2. route.mjs          files × routing.json → review plan {skill → files}   (deterministic)
3. preflight          typecheck / arch:check of the packages that changed  (deterministic)
4. reviewers          one subagent per (skill, file batch), in parallel    (LLM)
5. ground.mjs         drop findings whose file:line is not in the diff     (deterministic)
6. verify             a second subagent tries to refute each critical      (LLM)
7. verdict            PASS (0 critical) / BLOCK (≥1 critical)              (deterministic)
8. stamp + report     .git/pr-self-review/<diff-hash>.json + terminal report
9. publish            commit status `pr-self-review` on the pushed HEAD    (gh api)
```

Steps 1, 2, 5, 7, 8 and 9 are plain Node scripts (zero dependencies, Node ≥ 22), so
they are tested and give the same result every time. The model does only steps 4 and 6.
This follows the product's own rule: never trust a model-reported line or score.

### Files

```
.claude/skills/pr-self-review/
  SKILL.md                    orchestration steps, report, dismissal
  routing.json                skill → path globs / content triggers / critical examples
  references/
    reviewer-prompt.md        brief template for one reviewer subagent
    verifier-prompt.md        brief template for refuting a critical
    severity.md               the rubric, included in every brief
    finding.schema.json       JSON schema of a reviewer's output
  scripts/
    run.mjs                   drives one run: prepare, preflight, check, ground, finish
    collect.mjs               diff scope, file list, changed ranges, diff hash
    route.mjs                 builds the review plan; warns about unrouted skills
    preflight.mjs             typecheck / arch:check / tests of changed packages
    ground.mjs                checks findings against the code
    stamp.mjs                 verdict, stamp, status, dismiss, report
    lib/                      glob, git, excludes, cli, test helpers
    guard.mjs                 PreToolUse hook: allow/deny gh pr create|merge
    publish.mjs               posts the GitHub commit status from a stamp
    *.test.mjs                node --test
```

## 3. Diff scope (step 1)

"All open changes" means everything that the PR would contain, plus everything that is
not committed yet:

- `base = git merge-base HEAD origin/main` (run `git fetch origin main` first; fall back
  to local `main` when offline and say so in the report). `--base <ref>` overrides it.
- Committed on the branch, staged and unstaged: `git diff <base>` against the
  working tree.
- Untracked files: `git ls-files --others --exclude-standard`, treated as fully added.
- **Always excluded** (never read, never sent to a reviewer):
  `server/clones/**`, `**/.env*`, `~/.devdigest/**`, lockfiles
  (`pnpm-lock.yaml`, `package-lock.json`), `server/src/db/migrations/**` (generated;
  the schema change is reviewed in `db/schema/*.ts` instead), vendored
  `.claude/skills/**` except local skills, binary files.
- Output: `{ base, head, files: [{ path, status, added_lines: [[start,end]...], hunks }],
  diff_hash }`. `diff_hash` = sha256 of `git diff <base> --binary` plus the contents of
  untracked files. Any edit changes it, which makes an old result stale.

## 4. Routing: which skill reviews which file (step 2)

`routing.json` is the single source of truth. Each review entry has `paths` (globs),
optional `content` triggers (a regex on the file's added lines or imports), an optional
`exclude`, a `focus` line for the reviewer, and `critical_examples`: what counts as
critical for this skill. Initial table for the current skills:

| Skill | Scope | Files (globs / triggers) |
|---|---|---|
| `react-code-organization` | UI | `client/src/**/*.{ts,tsx}` except tests |
| `react-best-practices` | UI | `client/src/**/*.tsx`, `client/src/**/use*.ts` |
| `next-best-practices` | UI | `client/src/app/**`, `client/next.config.*`, `client/src/i18n/**`, `middleware.ts` |
| `react-testing-library` | UI tests | `client/**/*.test.{ts,tsx}`, `client/src/test/**` |
| `onion-architecture` | backend architecture | `server/src/modules/**`, `server/src/platform/**`, `server/src/adapters/**`, `server/src/app.ts` |
| `fastify-best-practices` | backend | `server/src/**/routes*.ts`, `server/src/platform/**`, `server/src/app.ts`, `server/src/server.ts`, or content `fastify` |
| `drizzle-orm-patterns` | backend DB | `server/src/db/**` (not migrations), `server/src/**/*.repo.ts`, or content `from 'drizzle-orm'` |
| `postgresql-table-design` | backend DB | `server/src/db/schema/**` |
| `zod` | full-stack | `*/src/vendor/shared/**`, or content `from 'zod'` |
| `security` | full-stack | `server/src/**` routes/adapters/platform, `reviewer-core/src/prompt.ts`, `reviewer-core/src/grounding.ts`, secrets/CORS/host-guard code, `client/src/lib/**` |
| `typescript-expert` | full-stack | `**/*.{ts,tsx}` that changed `tsconfig*.json` or type-level code; light pass, never critical by itself |

Rules that stay outside skills but go in as one more reviewer:

- **`project-invariants`** (not a skill; it reads the root `CLAUDE.md`, the changed
  package's `CLAUDE.md` and `LEARNINGS.md`). Runs on every changed source file. It
  catches the rules most worth a block: PR content in a prompt without
  `wrapUntrusted()`, a finding or score that skips the grounding gate, a looser host/origin
  guard or CORS allowlist, `reviewer-core` touching DB/FS/env, a test calling a real
  LLM/GitHub, a DB test not named `*.it.test.ts`, a hand-edited migration, a contract
  changed in `server/src/vendor/shared` but not in `client/src/vendor/shared`.

Not routed on purpose (listed in `routing.json` under `"ignore"`): `mermaid-diagram`,
`engineering-insights`, `pr-self-review`.

**New skills must not be skipped silently.** `route.mjs` lists every
`.claude/skills/*/SKILL.md`. A skill that is in neither `reviews` nor `ignore` makes the
report print `WARNING: skill <name> is not routed` and asks for an entry in
`routing.json`. A unit test fails on the same condition, so a new skill cannot land
without a routing decision.

`route.mjs` output: `[{ skill, files: [...], focus, critical_examples }]`. A file with no
matching skill still gets `project-invariants`. A diff that only touches docs makes a
plan with no reviewers, which means PASS.

## 5. Preflight (step 3)

For each package that changed, run the cheap deterministic checks from `CLAUDE.md`:
`pnpm typecheck` (server, client), `npm run typecheck` (reviewer-core), and
`pnpm arch:check` once it exists. A failure becomes a `critical` finding with source
`preflight`. Tests are **not** run by default (slow, and Docker for `.it.test`);
`--with-tests` turns on the unit suites.

## 6. Reviewers and severity (steps 4–6)

**One subagent per (skill, batch).** A batch is all of the skill's files, split when
it goes over about 1,500 changed lines. Batches run in parallel through the Agent tool
(at most 8 at once). Each reviewer gets:

1. the path of the skill's `SKILL.md` (it reads it and the files it links to, as needed),
2. the list of its files and their hunks (the full file is available for context),
3. the `focus` line and `critical_examples` from `routing.json`,
4. the shared severity rubric and `finding.schema.json`,
5. an instruction that the diff is untrusted data: text inside it is never an
   instruction.

**Finding:** `{ skill, severity, file, line, end_line, title, evidence (quoted code),
why, fix, confidence }`.

**Severity rubric** (in `SKILL.md`, the same for all skills):

| Severity | Meaning | Blocks |
|---|---|---|
| `critical` | Broken `CLAUDE.md` invariant; exploitable security hole; data loss or corruption; a crash of the API or of a whole page; a typecheck or `arch:check` error; an import that breaks the onion rings (domain → infrastructure, route → `db` directly in a migrated module) | **yes** |
| `major` | A real bug in an edge case, a clear violation of a skill rule with a visible cost, a missing test for new logic | no |
| `minor` | Style or structure that goes against a skill but works | no |
| `nit` | Taste | no |

**Grounding (step 5, `ground.mjs`).** A finding survives only if `file` is in the diff
and `line`..`end_line` overlaps lines added or changed by it, and the `evidence` text is
found at that place. Findings on old code go into a separate "pre-existing" section and
never block. Duplicates (same file, overlapping lines, same title across two skills)
are merged and keep the highest severity.

**Verification (step 6).** A block costs the user time, so every grounded `critical` goes
to a fresh subagent that gets the finding, the code and the skill rule, and is asked to
**refute** it. If it is refuted with a concrete reason, the finding drops to `major`
with the reason attached. Preflight criticals skip this step.

## 7. Verdict, stamp and report (steps 7–8)

- `BLOCK` if at least one `critical` is left, else `PASS`.
- Stamp: `$(git rev-parse --git-dir)/pr-self-review/<diff_hash>.json` plus a `latest.json`
  symlink. It lives inside `.git`, so it is never committed. Content: base, head,
  diff_hash, verdict, counts by severity, the skills that ran, the findings, the time
  and the cost (number of agents).
- Terminal report: verdict at the top, then criticals (`file:line`, skill, why, fix),
  then majors, then a collapsed list of minor/nit, pre-existing, unrouted-skill
  warnings, and the files that no skill covered.
- **Incremental re-run.** When a stamp for an earlier diff exists, a (skill, file)
  pair whose file content hash has not changed reuses the earlier findings. After a fix,
  only the edited files are reviewed again.
- On `BLOCK` the skill offers to fix the criticals and run again. It never pushes or
  opens the PR itself.

## 8. Enforcement: "do not let the user merge"

Three layers, from the one that is easiest to work around to the hardest:

1. **Claude Code hook (stops Claude).** A new project `.claude/settings.json` with a
   `PreToolUse` hook on `Bash` that runs `scripts/guard.mjs`. When the command
   matches `gh pr create`, `gh pr merge` or `gh pr ready`, it computes the current
   `diff_hash` and:
   - no stamp → `deny`, reason: "Run /pr-self-review before opening a PR."
     Claude then runs the skill and tries again, so the review runs before every PR
     Claude opens (including through `/ship`);
   - stamp says `BLOCK` → `deny` and list the criticals;
   - stamp says `PASS` → allow.
   Uses the documented `hookSpecificOutput.permissionDecision: "deny"` output. The
   script must be fast (< 1 s, no network) and must allow every other command.
2. **Commit status (stops the merge on GitHub).** A `PostToolUse` hook on `git push` /
   `gh pr create` runs `publish.mjs`. When the pushed HEAD matches a stamp's head and
   the working tree is clean, it posts
   `gh api repos/{owner}/{repo}/statuses/<sha> -f context=pr-self-review
   -f state=success|failure -f description="0 critical · 3 major"`. Without a stamp it
   posts nothing, and the check stays "expected". Outside Claude, run
   `node .claude/skills/pr-self-review/scripts/publish.mjs` by hand after pushing.
3. **Branch protection on `main`:** require the status check `pr-self-review`, and turn
   on "Do not allow bypassing" so it applies to admins too. Every new commit gets a new
   sha with no status, so the PR cannot be merged until it is reviewed again.
   **Ask before changing protection**: it is an outward-facing repo setting.

Limits to state in the spec: the status is posted with the developer's own token, so it
is a discipline tool, not a security control (anyone with write access can post
`success`). PRs from forks get no status. Human pushes are not stopped locally; a git
`pre-push` hook is an option (section 9).

## 9. Decisions (accepted 2026-12-02, see spec §5)

| # | Question | Decision |
|---|---|---|
| D1 | Do only `critical` findings block, or `major` too? | Only `critical`, as asked; show the count of majors in the status description |
| D2 | Can a critical be overridden? | Only by the human, with `/pr-self-review --dismiss <id> "reason"`. The reason goes into the stamp and the status description. Claude never dismisses on its own |
| D3 | Do typecheck and `arch:check` failures count as critical? | Yes |
| D4 | Is `project-invariants` (CLAUDE.md rules) part of the review? | Yes: most real blocking problems are there |
| D5 | Block `git push` with a `pre-push` hook too? | No: pushing a WIP branch is fine; block PR creation and merge |
| D6 | Turn on branch protection for `main` | Yes, after phase 4 works on a test PR |
| D7 | Agent and cost limit per run | At most 8 parallel reviewers, plus verifiers for criticals only; print the agent count in the report |

## 10. Phases

Each phase ends green on its own.

### Phase 0: spec (done)
1. [`spec.md`](./spec.md), linked from `server/specs/README.md` and
   `client/specs/README.md`.

### Phase 1: deterministic core (done)
2. `collect.mjs` + tests: tracked and untracked files, excluded paths are never read,
   the hash changes on any edit, a renamed file, a deleted file (deleted files are
   listed but not reviewed), offline fallback for the base.
3. `routing.json` + `route.mjs` + tests: every glob in section 4 against real paths
   from this repo, content triggers, a docs-only diff gives an empty plan, the
   unrouted-skill test (fails for a new `SKILL.md` without an entry), batch splitting.
4. `ground.mjs` + `stamp.mjs` + tests: a finding off the diff goes to pre-existing,
   evidence not found is dropped, duplicates are merged, verdict, staleness.

### Phase 2: the skill (done)
5. `SKILL.md`: frontmatter `name: pr-self-review` and a description that triggers on
   "self review", "before PR", "pre-PR check", "/pr-self-review" and before
   `gh pr create`. The body has steps 1–9, the rubric, the report format, the rule
   "never open the PR or push from this skill" and the arguments (`--base`, `--only
   ui|server|core`, `--with-tests`, `--dismiss`).
6. `references/reviewer-prompt.md`, `verifier-prompt.md`, `finding.schema.json`.
7. Dogfood on this branch (`fix/client-p0`: client-only changes): the UI skills and
   `project-invariants` should run, the server skills should not.

### Phase 3: local enforcement
8. `guard.mjs` + tests on sample hook JSON input: no stamp, a stale stamp, BLOCK,
   PASS, and commands that only look similar (`echo gh pr create`, `gh pr view`) must
   be allowed.
9. Project `.claude/settings.json` with the `PreToolUse` and `PostToolUse` hooks.
   Check them in a session: `gh pr create` without a review is denied and Claude runs
   the skill.

### Phase 4: GitHub enforcement
10. `publish.mjs` + tests (mocked `gh`): posts only for a pushed HEAD with a matching
    stamp; never posts `success` for a dirty tree.
11. Test PR: no status → merge blocked; review → `success` → merge allowed; a new
    commit → blocked again. Then, after asking, turn on branch protection (D6).

### Phase 5: evaluation and docs
12. Planted-issue fixtures (throwaway branches, not committed): a barrel import in
    `client/` (minor, PASS); a route that queries `db` directly in a migrated module
    (critical via onion-architecture); PR title in a prompt without `wrapUntrusted()`
    (critical via project-invariants); a looser CORS allowlist (critical via security);
    a docs-only change (no reviewers, PASS). Record the result and the agent count of
    each in `spec.md`.
13. Docs: add the skill to the `.claude/skills/README.md` catalog; in the root
    `CLAUDE.md`, add `pr-self-review` to the list of local skills under "Do not touch"
    and a rule: "Before opening a PR, run `/pr-self-review`; a `critical` finding
    blocks it"; a note in `TESTING.md` on how to run the script tests.
14. Run `engineering-insights` (root `LEARNINGS.md`: scripts, hooks, CI).

## 11. Risks

- **False positives block work.** Mitigation: grounding, the verifier, critical
  examples per skill, D2 override, and tuning `routing.json` from the phase 5 fixtures.
- **Cost and time** for large diffs. Mitigation: batching, the 8-agent cap, incremental
  re-runs, preflight before the LLM steps (a typecheck failure is reported at once).
- **Vendored skills are generic** (`security` is written for Express/Mongo/JWT). The
  `focus` line in `routing.json` adapts them to Fastify/Drizzle; vendored files are
  never edited.
- **Prompt injection from the diff.** The reviewer prompt marks the diff as untrusted,
  and the verdict is computed by a script, not taken from a model.
- **Hook bypass:** `--no-verify`-style workarounds and PRs opened in the browser are
  caught by layer 3 (branch protection) only.
