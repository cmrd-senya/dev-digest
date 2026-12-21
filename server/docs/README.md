# server: code map

Where things are in `@devdigest/api` and how a request travels. The API map, env
vars and the DI diagram are in [`../README.md`](../README.md), conventions in
[`../CLAUDE.md`](../CLAUDE.md), past pitfalls in [`../LEARNINGS.md`](../LEARNINGS.md),
feature specs in [`../specs/`](../specs/README.md).

## Map

| Concern | Path |
|---|---|
| App assembly (plugins, error handler, modules) | `src/app.ts` (`buildApp`, also what tests call), `src/server.ts` |
| DI container, errors, config | `src/platform/` (`container.ts`, `errors.ts`) |
| Feature modules | `src/modules/<name>/routes.ts`, registered in `src/modules/index.ts` |
| PR import + PR list aggregates | `src/modules/pulls/` (`routes.ts`, `findings.ts`, `status.ts`) |
| Review runs, reviews, findings | `src/modules/reviews/` (`routes.ts` → `service.ts` → `run-executor.ts`; `repository/*.repo.ts`) |
| Skills (CRUD, import preview, versions) | `src/modules/skills/` (`import.ts` = pure .md/.zip extraction; body snapshots in `skill_versions`, list + restore in `repository.ts`); agent links + counts in `modules/agents/repository.ts` |
| Conventions Extractor | `src/modules/conventions/` (`helpers.ts` = pure grounding gate + re-scan dedupe, `prompt.ts` = the one structured call; `service.ts` declares its ports, `repository.ts` = `DrizzleConventionsRepository`); wired in `platform/container.ts` as `container.conventions` via the `index.ts` factory; samples from `container.repoIntel.getConventionSamples` |
| Blast Radius | `src/modules/blast/` (`helpers.ts` = pure facade→contract mapping, `service.ts` declares its ports, `repository.ts` = PR + `pr_files` read); wired as `container.blast`; data from `container.repoIntel.getBlastRadius` |
| Project Context | `src/modules/context/` (`helpers.ts` = pure category / dedupe / truncation / budget, `walk.ts` = Markdown walk of a clone, `service.ts` declares its ports + `buildRunSpecs`, `repository.ts` = `agent_context_docs` / `skill_context_docs`); wired as `container.context` (gets `EXCLUDED_DIRS` from repo-intel through the container). A list over 2,000 docs flags attachments beyond the cap as missing |
| PR Brief | `src/modules/brief/` (`helpers.ts` = pure sections / 8 000-token budget / hunk ranges / grounding, `prompt.ts` = system text + message assembly, `constants.ts` = quotas and limits, `service.ts` declares its ports, `repository.ts` = `pr_brief` + PR read); wired as `container.brief` from `reviewRepo`, `blast`, `context.buildRepoDocs`, `github().getIssue`, `tokenizer` and `resolveFeatureModel('risk_brief')`. Docs for the brief come from `ContextService.buildRepoDocs` (any agent's + enabled skills' attachments of the repo) |
| Intent Layer | `src/modules/intent/` (`refs.ts` = pure PR-body reference parsing (issues, docs, external links, ticket keys) and limits, `helpers.ts` = pure confidence / sections / hunk headers / output clipping, `prompt.ts` = system text + `fitTotal` 6 000-token budget, `constants.ts` = quotas and limits, `service.ts` declares its ports + single-flight `derive` / `forReview`, `repository.ts` = PR ⋈ repo read); `pr_intent` persisted by `reviews/repository/pull.repo.ts` (`upsertIntent`, `getIntentRecord`); wired as `container.intent` from `reviewRepo`, `github().getIssue`, `git.readFileAt` / `fetchPullHead`, `tokenizer` and `resolveFeatureModel('review_intent')` |
| Shared prompt-budget helpers | `src/modules/_shared/prompt-sections.ts` (`renderSection`, `fitText`, `packLines`, `hunkRanges`, `hunkHeaders`, `messagesTokens`, `clip`), used by PR Brief and Intent Layer |
| Indexing / repo map | `src/modules/repo-intel/` (own [`README.md`](../src/modules/repo-intel/README.md)) |
| External systems (LLM, GitHub, git, …) | `src/adapters/<name>/`; test doubles in `src/adapters/mocks.ts` |
| DB schema / migrations | `src/db/schema/<domain>.ts` / `src/db/migrations/` (generated, never hand-edit) |
| Contracts (canonical copy) | `src/vendor/shared/contracts/` (`@devdigest/shared`) |
| Server-side system prompts (onboarding) | `src/prompts/`; built-in reviewer prompts are documented in `docs/agent-prompts/` at the repo root |
| Tests | `test/` (`*.it.test.ts` = needs Docker / Postgres) |

## Flows

**Review run.** `POST /pulls/:id/review` (reviews `routes.ts`) → `ReviewService`
creates `agent_runs` rows and returns ids → `run-executor.ts` runs in the background:
loads the diff, resolves the PR intent once for all agents (`container.intent.forReview`:
cached / stale / derived / unavailable, logged as `Intent: …` lines in every run's Live
Log), gathers repo-intel context, calls `reviewPullRequest` (with `intent` when
available) from
`@devdigest/reviewer-core` with the agent's LLM adapter, persists `reviews` +
`findings` + run tokens/cost, and streams progress over `container.runBus` (SSE).

**Model call limits (SPEC-05).** Before `reviewPullRequest`, `run-executor.ts` logs a
`Model limits: …` line and picks the attempt bound by the agent's provider:
`REVIEW_STREAM_TIMEOUT_MS` (900 s) for `openrouter`, `REVIEW_LLM_TIMEOUT_MS` (180 s)
for `openai` / `anthropic` (`modules/reviews/constants.ts`). It also passes
`maxTokens: REVIEW_MAX_TOKENS` and one `AbortController` signal per run, aborted by
the agent deadline (`AGENT_MODEL_DEADLINE_MS`, 1 800 s → `AgentDeadlineError`) or by
Cancel through `RunBus.onCancel` (→ `RunCancelledError`). `raceAbort` (reviews
`helpers.ts`) stops waiting even if the provider ignores the signal; a late result
and its events are dropped. `completeAgentRun` updates only rows still `running`
(returns `false` otherwise), so a cancelled run is never overwritten, and
`cancelRunIfRunning` writes `error: 'Cancelled by user'`. Tests shorten the limits
with `ContainerOverrides.deadlines` (`container.deadlines`, also the brief's
`timeoutMs`), never an env var. The OpenAI and Anthropic adapters
(`adapters/llm/*.ts`) use `callWithDeadline` from `@devdigest/reviewer-core`: a real
per-attempt abort of the HTTP request and the only retry layer (SDK `maxRetries: 0`).

**PR list.** `GET /repos/:id/pulls` (pulls `routes.ts`) syncs PRs from GitHub when
a token exists, then adds per-PR aggregates computed on read, each in one grouped
query: latest `score`, `cost_usd` (sum of done runs), and `findings` (severity
counts over the latest review of each agent + preview, `findings.ts`).

**Conventions extraction.** `POST /repos/:id/conventions/extract` (conventions
`routes.ts`) → `ConventionsService.extract`: top-12 ranked files from repo-intel +
root configs read with `readContainedFile` → one `completeStructured` call with the
`conventions` feature model → `groundCandidate` drops any candidate whose file was
not sent or whose snippet is not in it → dedupe against accepted/rejected rows →
replace pending rows. Runs inside the request (one bounded call, no SSE).

**Blast radius.** `GET /pulls/:id/blast` (blast `routes.ts`) → `BlastService.forPull`:
the PR's `pr_files` paths and patches → one `repoIntel.getBlastRadius` call
(persistent index; ripgrep fallback tagged `degraded`). The facade scopes changed
symbols to the diff hunks (`repo-intel/diff.ts`) and walks references into route
and cron handlers (`repo-intel/blast-walk.ts`, over `file_facts.sites`) →
`mapBlastResult` groups the flat callers by `viaSymbol`, takes endpoints/crons from
`factsBySymbol`, builds stats + summary → validated by the `BlastRadiusReport`
response schema. No model call.

**Project context at run time.** `run-executor.ts` → `container.context.buildRunSpecs`
(after the skills, outside the enrichment budget): the agent's own attachments for the
PR's repo, then those of its linked, enabled skills, deduped → each read from the clone
with `readContainedFile` (unreadable → `specs_missing`) → `path:` line + content,
truncated to 20,000 tokens → 50,000-token block budget (skips logged) → passed as
`specs` to `reviewPullRequest`, which wraps each under `## Project context`. The trace
stores `specs_read`, `specs_missing` and `prompt_assembly.specs_tokens`.

**PR Brief.** `GET /pulls/:id/brief` reads `pr_brief.json`, validates it with
`PrBriefRecord` (invalid → `brief: null` + a warning) and compares `head_sha` for
`stale`. `POST` (rate limit 5/min) → `BriefService.generate`: 404 → 409 without
`pr_files` → 409 `brief_in_progress` (in-memory per PR) → model + key resolved first
(missing key → `config_error`) → facts gathered one by one (Intent, closing-keyword
linked issue with a 5 s timeout, Blast via `container.blast`, latest-per-agent
undismissed findings, repo docs); each failure only adds to `missing_sources` →
sections rendered by `renderSection` (one `wrapUntrusted` block each, hunk headers
only, never code) within per-section quotas → `enforceTotalBudget` over the complete
messages (drops docs → findings → linked issue → blast callers, then shrinks the body)
→ one `completeStructured` (`BriefModelOutput`, 1 500 tokens, 60 s) → `groundBrief`
(paths must match `pr_files` or non-degraded Blast callers; lines must lie in a hunk
or be a caller line) → upsert with `usage`, `input_tokens`, `dropped` → re-read
`head_sha` for `stale`. One log line per generation (`pr brief generated` / `failed`).

**Intent (SPEC-06).** `GET /pulls/:id/intent` reads `pr_intent` (legacy rows without
`head_sha` → `confidence: low`, `stale: true`). `POST` (rate limit 6/min) →
`IntentService.derive`: 404 → 409 `intent_in_progress` (in-memory single-flight per PR,
shared with the review's `forReview`) → model + key resolved first (`config_error`) →
sources: title, body, up to 3 issues of this repo (`getIssue`, 5 s each, parallel), up
to 3 documents read with `GitClient.readFileAt` at the PR `head_sha` (one
`fetchPullHead` when the commit is missing, 5 s for all), external links / other repos /
ticket keys recorded as `unavailable` without any request, `pr_files` hunk headers
only → sections in quotas, `fitTotal` ≤ 6 000 tokens → one `completeStructured`
(`IntentModelOutput`, 800 tokens, 60 s) → clip, confidence from the sources (never the
model) → upsert → re-read `head_sha` for `stale`. One log line per derivation
(`pr intent derived` / `pr intent failed`) with sizes, model, tokens and source
statuses, never source text or code.

**Test isolation (SPEC-06 D11).** With `NODE_ENV=test`, `Container.llm()` and
`Container.github()` refuse to build a real client from stored secrets; tests inject
mocks through `ContainerOverrides` (candidate-key builds for "Test connection" are
unchanged).

**PR detail reads.** `GET /pulls/:id/reviews` (reviews with findings and run usage),
`GET /pulls/:id/runs` (timeline), `GET /runs/:id` (one run + the review it
produced; polled by the devdigest-mcp server), `GET /runs/:id/trace` (stored run trace).

## Before you change

- Add a contract field to `src/vendor/shared` **and** `client/src/vendor/shared`.
- Scope every query by `workspaceId`; avoid N+1 on list endpoints (one `IN` query,
  group in JS).
- After a schema change: `pnpm db:generate && pnpm db:migrate`.
