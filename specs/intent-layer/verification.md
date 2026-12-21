# Intent Layer (SPEC-06): verification report

Date: 2026-12-20 · Branch: lab02 @ 7345e2e + uncommitted working tree (53 modified/deleted files, 13 untracked paths) · Spec: [spec.md](./spec.md) · Plan: [plan.md](./plan.md)

## Verdict
**PASS WITH GAPS**

The spec has no P1/P2/P3 tags, so each AC is treated as required. I traced all 96 acceptance criteria to code, and the code implements each one as written. Every check passes: typecheck and tests in reviewer-core, server unit, server integration (Docker), client and mcp. No non-goal is violated. The gaps:
1. **No new test asserts any SPEC-06 behaviour.** The user deferred tests for this iteration. Every AC verdict below rests on code reading plus green regression suites, not on assertions. 0 of 96 ACs have an asserting test.
2. One edge case is only Partial (E6: an extension-less `../../etc/passwd` is ignored, not recorded as `invalid path`).
3. The manual Finish checks are still open (real-key run, 429, narrow window).
4. `.claude/agents/plan-verifier.md` was changed, although the plan lists that change under "Not in this plan". The user authorised it ("додай хук"), but plan Finish p.4 says agent files were not changed.

I checked the suspicious smoke-run line "Scope filter: dropped 2, kept 2 out-of-scope signal(s)" and it is correct. K counts every kept out-of-scope finding (security plus the one CRITICAL signal), as plan D14 defines. The plan's own Phase 6 scenario expects exactly "dropped 2, kept 2". See AC-64, AC-65 and AC-67.

Coverage: ACs 96/96 met by code (0/96 with an asserting test, deferred by user) · Edge cases, NFR and untrusted inputs 43/45 (1 Partial, 1 Missing: tests) · Non-goals 8/8 respected · Plan steps 45/56 done (41 done + 4 deviated with justification; 10 test steps deferred by user; 1 manual step pending) · Decisions 25/25 followed · Risks 13/14 mitigations present (1 N/A) · Checkpoints 8/8 green now (db:generate/db:migrate not run, see Checks) · Not in this plan 4/5 respected (1 built anyway, user-authorised)

## Checks
| Command | Result |
|---|---|
| `cd reviewer-core && npm run typecheck` | pass |
| `cd reviewer-core && npm test` | pass: 7 files, 70/70 tests |
| `cd server && pnpm typecheck` | pass |
| `cd server && pnpm exec vitest run --exclude '**/*.it.test.ts'` | pass: 38 files, 411/411 (brief-helpers / brief-prompt / brief-service unchanged and green) |
| `cd server && pnpm exec vitest run .it.test` | pass: 14 files, 85/85 (Docker available, nothing skipped) |
| `cd client && pnpm typecheck` | pass |
| `cd client && pnpm test` | pass: 47 files, 253/253 |
| `cd mcp && pnpm typecheck && pnpm test` | pass: 4 files, 30/30 |
| `cd server && pnpm db:generate` ("No schema changes") | **not run**: the verifier's Bash guard refuses `db:generate` / `db:migrate`, and the task forbids migrations. Indirect evidence: migration `server/src/db/migrations/0015_cultured_next_avengers.sql` contains only nullable `ADD COLUMN`s, with `meta/0015_snapshot.json` and a journal entry `_journal.json` idx 15, so the generator's shape is intact. The integration tests (85/85) ran against the migrated schema. |
| Read-only agent guard (live) | My own `cmd > file` and `awk 'NR>1'` calls were refused by `.claude/hooks/plan-verifier-bash-guard.sh` ("output redirection to a file"). This is direct evidence for NFR-10. |

## Requirements
"no test (deferred by user)" means that no test asserts the behaviour; the user deferred tests to a later iteration. All paths are relative to the repo root.

| ID | Pri | Requirement (short) | Verdict | Evidence (code `path:line`, assertion `path:line`) | Note |
|---|---|---|---|---|---|
| AC-1 | — | `IntentModelOutput` contract | Met (code) | `server/src/vendor/shared/contracts/intent.ts:14-19` | no test (deferred by user) |
| AC-2 | — | `IntentConfidence`, `IntentSourceKind`, `IntentSource` | Met (code) | `contracts/intent.ts:21-36` | no test (deferred) |
| AC-3 | — | `PrIntentRecord` (nullable head_sha/provider/model/created_at), `PrIntentResponse` | Met (code) | `contracts/intent.ts:45-66` | Nullability matches AC-3 after OQ-A was folded in; no test (deferred) |
| AC-4 | — | client copy of contracts, same shape | Met (code) | `diff` of both `contracts/intent.ts` = identical; client `contracts/findings.ts:62`, `contracts/trace.ts:56`, `index.ts` export; old `PrIntentRecord` removed in both `review-api.ts` | `cd client && pnpm typecheck` passes; no copy-comparison test (deferred) |
| AC-5 | — | nullable `pr_intent` columns via generated migration | Met (code) | `server/src/db/schema/reviews.ts:58-69`; `migrations/0015_cultured_next_avengers.sql` | db:generate not re-run (see Checks); no test (deferred) |
| AC-6 | — | save replaces previous row, with head_sha | Met (code) | `modules/reviews/repository/pull.repo.ts:57-76` (`onConflictDoUpdate` sets every column); `modules/intent/service.ts:333-347` (`head_sha: pull.headSha`) | no test (deferred) |
| AC-7 | — | legacy row → stale, low | Met (code) | `pull.repo.ts:87-95`; `modules/intent/helpers.ts:222-225` | no test (deferred) |
| AC-8 | — | GET returns stored intent, no model/GitHub | Met (code) | `modules/intent/service.ts:168-173`; `routes.ts:18-25` | no test (deferred) |
| AC-9 | — | GET without intent → 200 `intent: null` | Met (code) | `service.ts:171-172`; `isIntentStale(null)` = false, `helpers.ts:223` | no test (deferred) |
| AC-10 | — | stale by head_sha on GET and POST | Met (code) | `service.ts:172, 185, 350`; `helpers.ts:222-225` | POST re-reads head after the call; no test (deferred) |
| AC-11 | — | 404 for missing/other-workspace PR | Met (code) | `modules/intent/repository.ts:49-68` (workspace-scoped join); `service.ts:170, 178` | no test (deferred) |
| AC-12 | — | POST derives synchronously, returns response | Met (code) | `service.ts:176-188`; `routes.ts:27-34` | no test (deferred) |
| AC-13 | — | failure keeps old row, standard envelope | Met (code) | `service.ts:315-324` (save only after a successful call, `:347`); `ExternalServiceError`/`AppError` go through the standard handler | no test (deferred) |
| AC-14 | — | no key → config error "Settings", no model call | Met (code) | `service.ts:284-291` (before gather and call); `platform/errors.ts:44-47` (`config_error`) | no test (deferred) |
| AC-15 | — | 409 `intent_in_progress` while in flight | Met (code) | `service.ts:179-181, 240-253` (check-and-set without an await in between) | no test (deferred) |
| AC-16 | — | POST rateLimit 6/min | Met (code) + Manual | `routes.ts:29`; `constants.ts` `INTENT_RATE_LIMIT = { max: 6, timeWindow: '1 minute' }` | 429 needs a running API (Manual M5); no test (deferred) |
| AC-17 | — | `PrIntentResponse` as 200 schema | Met (code) | `routes.ts:20, 29` | no test (deferred) |
| AC-18 | — | gather all sources into `sources` with status | Met (code) | `service.ts:371-417` | no test (deferred) |
| AC-19 | — | issue refs `#N`, closes/fixes/resolves, this-repo issue URL | Met (code) | `modules/intent/refs.ts:152` (`ISSUE_RE` covers every keyword form), `:104-111` (URL, case-insensitive owner/repo) | no test (deferred) |
| AC-20 | — | doc refs: blob URL, relative .md/.mdx/.txt (link or token) | Met (code) | `refs.ts:113-124` (blob), `:137-141` (path), `:172-177` (Markdown link), `:195-200` (token) | no test (deferred) |
| AC-21 | — | ≤3 issues, ≤3 docs, in order, dedup, rest `limit` | Met (code) | `refs.ts:213-222` (dedup, order), `:238-275` (`applyLimits`) | no test (deferred) |
| AC-22 | — | one best-effort `github().getIssue` | Met (code) | `service.ts:389-398`; `platform/container.ts:210` | no retry; no test (deferred) |
| AC-23 | — | doc read via git adapter, normalized path | Met (code) | `service.ts:424-465`; `adapters/git/simple-git.ts:306-331` (`readFileAt` at head_sha) | no test (deferred) |
| AC-24 | — | path escaping root → not read, `invalid path` | Met (code) | `refs.ts:63-80` (`normalizeDocPath`), `applyLimits` `doc_invalid` → `invalid path` without I/O; adapter guard `simple-git.ts:30-43` | Applies to doc-extension paths; see E6 for the extension-less case. No test (deferred) |
| AC-25 | — | fetch failure → `unavailable` with reason, continue | Met (code) | `service.ts:394, 429-462, 571-581` | no test (deferred) |
| AC-26 | — | external hosts, doc-like URLs, ticket keys → external, no network | Met (code) | `constants.ts` `EXTERNAL_HOSTS`, `DOC_LIKE_URL_*`; `refs.ts:128-132, 204-211` | OQ-C folded into the spec and implemented; no test (deferred) |
| AC-27 | — | external ref = host + path, no query/fragment | Met (code) | `refs.ts:41-43` | no test (deferred) |
| AC-28 | — | other GitHub repo → external/unavailable | Met (code) | `refs.ts:111, 116, 190` | reason `other repository, not fetched`; no test (deferred) |
| AC-29 | — | `missing_context` human lines | Met (code) | `helpers.ts:192-200` (`issue #42: not found`, `linear.app/…: external, not fetched`) | no test (deferred) |
| AC-30 | — | bare `@@ -a,b +c,d @@`, ≤12 per file, `+K more hunks` | Met (code) | `modules/_shared/prompt-sections.ts:59-67` (anchored regex, `m[0]`, body lines can never start with `@@`); `helpers.ts:147-153` | no test (deferred) |
| AC-31 | — | no `pr_files` → `files` unavailable `files not loaded` | Met (code) | `service.ts:411-415` | no test (deferred) |
| AC-32 | — | meaningful body (strip comments, headings, empty checkboxes, URLs; ≥40) | Met (code) | `helpers.ts:45-53` | heading strip from OQ-B is included; no test (deferred) |
| AC-33 | — | high | Met (code) | `helpers.ts:56-60` | no test (deferred) |
| AC-34 | — | medium | Met (code) | `helpers.ts:61` | no test (deferred) |
| AC-35 | — | low otherwise | Met (code) | `helpers.ts:62` | no test (deferred) |
| AC-36 | — | confidence never from model | Met (code) | `service.ts:329-331` (model output carries no confidence; `computeConfidence` uses sources only) | no test (deferred) |
| AC-37 | — | per-section quotas, total ≤6 000 | Met (code) | `constants.ts` `SECTION_QUOTAS` (sum 6 000); `prompt.ts:36-53, 78-106` (`fitTotal`); `service.ts:556-563` | no tokenizer budget test (deferred) |
| AC-38 | — | over-quota text cut with marker, `truncated` | Met (code) | `helpers.ts:70-78, 96-101`; `service.ts:513-514` | no test (deferred) |
| AC-39 | — | packed in order, rest `budget` | Met (code) | `helpers.ts:102-112`; `service.ts:508-526` | no test (deferred) |
| AC-40 | — | files by churn, `+N more files`, `truncated` | Met (code) | `helpers.ts:160-178` | no test (deferred) |
| AC-41 | — | exactly one `completeStructured` | Met (code) | `service.ts:305-314` (single call site per derivation) | no test (deferred) |
| AC-42 | — | model from `resolveFeatureModel(...,'review_intent')`, no literal | Met (code) | `container.ts:216`; `grep deepseek\|gpt-\|claude-` in `modules/intent/` = no hits | no grep test (deferred) |
| AC-43 | — | default openrouter / deepseek/deepseek-v4-flash in 3 places | Met (code) | `server/src/vendor/shared/contracts/platform.ts:56-57`, `client/src/vendor/shared/contracts/platform.ts:56-57`, `client/src/lib/feature-models.ts:25-26` | no test (deferred) |
| AC-44 | — | all PR text via `wrapUntrusted`; system guard | Met (code) | `_shared/prompt-sections.ts:72-74` (`renderSection`, the only section producer); `intent/prompt.ts:14-28` (guard text) | no test (deferred) |
| AC-45 | — | system lists unavailable sources + "don't invent" | Met (code) | `intent/prompt.ts:26-30, 36-53` (list inside `wrapUntrusted('missing_context')`, D3) | no test (deferred) |
| AC-46 | — | no patch line except hunk headers | Met (code) | `helpers.ts:147-153` uses `hunkHeaders` only; the patch never enters any other section | no test (deferred) |
| AC-47 | — | maxTokens 800, 60 s | Met (code) | `service.ts:301-313`; `constants.ts` `INTENT_MAX_TOKENS = 800`, `INTENT_TIMEOUT_MS = 60_000` | no test (deferred) |
| AC-48 | — | clip summary 300 / item 160 / ≤6 | Met (code) | `helpers.ts:211-219`; `_shared/prompt-sections.ts:166-169` | no test (deferred) |
| AC-49 | — | executeRuns derives after diff, before first agent | Met (code) | `modules/reviews/run-executor.ts:166-175` | no test (deferred) |
| AC-50 | — | once per executeRuns, shared by all agents | Met (code) | `run-executor.ts:169-175` (outside the agent loop), `:184` (passed to each agent) | no test (deferred) |
| AC-51 | — | review waits for an in-flight manual derivation | Met (code) | `service.ts:197-198, 206-207, 217-230` | no test (deferred) |
| AC-52 | — | stale used as is + sha in Live Log | Met (code) | `service.ts:232-237`; `reviews/helpers.ts:192-197` | run-deadlines.it seeds a cached row; that test asserts deadlines, not this. No test (deferred) |
| AC-53 | — | failure → review continues without intent, reason logged | Met (code) | `service.ts:211-213`; `run-executor.ts:173-175`; `reviews/helpers.ts:185-187` | no test (deferred) |
| AC-54 | — | intent passed as `{summary,in_scope,out_of_scope,confidence}` | Met (code) | `reviews/helpers.ts:166-173`; `run-executor.ts:334` | no test (deferred) |
| AC-55 | — | `## PR intent (derived)` in `wrapUntrusted('intent')` before diff | Met (code) | `reviewer-core/src/prompt.ts:67, 83-90, 193-195` | no test (deferred) |
| AC-56 | — | trusted scope instruction outside `<untrusted>` | Met (code) | `reviewer-core/src/prompt.ts:70-73, 90` | no test (deferred) |
| AC-57 | — | no intent → prompt identical | Met (code) | `prompt.ts:193-194` (section only when `parts.intent`); `run.ts:233-246` (no event without intent) | `assembly` gains `intent: null` (trace field, not prompt text). The P3.1 baseline snapshot was skipped; no test (deferred) |
| AC-58 | — | intent in every map-reduce chunk | Met (code) | `reviewer-core/src/review/run.ts:152-161, 196` | no test (deferred) |
| AC-59 | — | `Finding.scope` nullish, absent = in | Met (code) | `contracts/findings.ts:62-67`; `scope.ts:39` (`scope !== 'out'` → keep) | no test (deferred) |
| AC-60 | — | `PromptAssembly.intent` slot | Met (code) | `contracts/trace.ts:55-57`; `prompt.ts:212`; `run-executor.ts:591`; client `TraceBody.tsx:112-113` | no test (deferred) |
| AC-61 | — | pure `applyScopeFilter` exported | Met (code) | `reviewer-core/src/review/scope.ts:26-52` (no I/O, copies input); `reviewer-core/src/index.ts:42` | no test (deferred) |
| AC-62 | — | filter after grounding; score from survivors | Met (code) | `run.ts:233, 252` | grounding gate unchanged; no test (deferred) |
| AC-63 | — | high/medium drop `scope: out` | Met (code) | `scope.ts:30, 47-48` | no test (deferred) |
| AC-64 | — | security never dropped, not counted in limit | Met (code) | `scope.ts:40-42` (kept before the CRITICAL branch; does not set `signalUsed`) | Security is counted in the event's K (`keptOutOfScope`), not in the limit; consistent with D14. No test (deferred) |
| AC-65 | — | exactly one non-security CRITICAL out-of-scope kept | Met (code) | `scope.ts:43-46` (first CRITICAL only, `signalUsed`) | no test (deferred) |
| AC-66 | — | low/absent → drop nothing | Met (code) | `scope.ts:30-31` | no test (deferred) |
| AC-67 | — | dropped with `out of scope` + event | Met (code) | `run.ts:236-242, 254` | "dropped 2, kept 2" is the expected result for the plan's P6.4 fixture (SUGGESTION and 2nd CRITICAL dropped; security and 1st CRITICAL kept). Not a bug. No test (deferred) |
| AC-68 | — | `findings.scope` column + `FindingRecord.scope` | Met (code) | `schema/reviews.ts:46`; `review.repo.ts:58`; `reviews/helpers.ts:56`; D13 `run-executor.ts:368-371` | no test (deferred) |
| AC-69 | — | Intent in left grid card, Blast right | Met (code) | `client/.../PrBrief/PrBrief.tsx:99-104` | no test (deferred) |
| AC-70 | — | `IntentCard` via `usePrIntent`, independent of brief | Met (code) | `client/.../IntentCard/IntentCard.tsx:24-28`; `client/src/lib/hooks/intent.ts:19-25` | no test (deferred) |
| AC-71 | — | no brief → only Intent, no divider/Risk areas | Met (code) | `PrBrief.tsx:101` (`footer` undefined); `IntentCard.tsx:94-99` | no test (deferred) |
| AC-72 | — | brief → divider + Risk areas in same card | Met (code) | `PrBrief.tsx:101`; `RiskAreas.tsx:18-22` (`embedded`); `IntentCard.tsx:94-99` | no test (deferred) |
| AC-73 | — | PrBrief no longer renders `brief.intent` | Met (code) | `PrBrief.tsx` (no `brief.intent` reference); `PrBrief/IntentCard.tsx` deleted | the old AC-57 test was deleted with no replacement; no test (deferred) |
| AC-74 | — | italic quoted summary, ✓ IN / ✕ OUT columns | Met (code) | `IntentCard.tsx:133-137`; `IntentCard/styles.ts` `summary.fontStyle: "italic"`, `inHeading var(--ok)`, `outHeading var(--text-muted)`; `messages/en/intent.json` `summary "“{text}”"` | no test (deferred) |
| AC-75 | — | empty list → heading + `—` | Met (code) | `IntentCard.tsx:143-158` | no test (deferred) |
| AC-76 | — | confidence badge with text and color | Met (code) | `IntentCard.tsx:104-115`; `IntentCard/constants.ts` | The header uses `Icon.Target` and the CSS-uppercased "Intent" instead of the literal `◎` glyph. No test (deferred) |
| AC-77 | — | Stale badge with tooltip | Met (code) | `IntentCard.tsx:42, 117-127`; `intent.json` `stale.tooltip` | no test (deferred) |
| AC-78 | — | Re-derive ghost icon button, aria-label, usage tooltip | Met (code) | `IntentCard.tsx:43-52`; `IntentCard/helpers.ts` `usageTooltip` | `Button kind="ghost"` instead of `IconBtn` (documented deviation). No test (deferred) |
| AC-79 | — | collapsed `Sources: N used · M unavailable` | Met (code) | `IntentCard.tsx:161-178` | no test (deferred) |
| AC-80 | — | expanded list + `Missing context: …` | Met (code) | `IntentCard.tsx:179-196` | no test (deferred) |
| AC-81 | — | `intent: null` → header, text, Derive intent | Met (code) | `IntentCard.tsx:74-81` | no test (deferred) |
| AC-82 | — | POST + invalidate `["intent",id]`, `["brief",id]` in onSuccess | Met (code) | `client/src/lib/hooks/intent.ts:28-37` | no test (deferred) |
| AC-83 | — | Derive/Re-derive disabled + spinner while pending | Met (code) | `IntentCard.tsx:49-50, 82-86` | no test (deferred) |
| AC-84 | — | skeleton while pending and no intent | Met (code) | `IntentCard.tsx:82-90` | no test (deferred) |
| AC-85 | — | derive error inline + Retry, old intent stays | Met (code) | `IntentCard.tsx:65-72, 92` | no test (deferred) |
| AC-86 | — | GET error inline + Retry | Met (code) | `IntentCard.tsx:58-64` | no test (deferred) |
| AC-87 | — | intent text and refs as React text | Met (code) | `IntentCard.tsx:133, 153, 186` (no `dangerouslySetInnerHTML`, no Markdown) | no test (deferred) |
| AC-88 | — | columns stack on narrow width | Met (code) + Manual | `IntentCard/styles.ts` `columns.gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))"` | visual check M6; no test (deferred) |
| AC-89 | — | strings from `intent.json` via `useTranslations("intent")` | Met (code) | `IntentCard.tsx:25, 105, 118, 130, 144, 162`; `client/messages/en/intent.json` | no test (deferred) |
| AC-90 | — | "Outside PR scope" badge on `scope: out` | Met (code) | `FindingCard.tsx:64`; `messages/en/prReview.json` `finding.outOfScope` | no test (deferred) |
| AC-91 | — | one pino record with all fields | Met (code) | `service.ts:263-276, 295-297, 325-327, 359-367` | no fake-logger test (deferred) |
| AC-92 | — | no body/issue/doc/hunk/code/keys in pino or Live Log | Met (code) | `service.ts:122-136` (only sizes, ids, statuses, `ref`); `errorText` ≤200 chars `:139-144`; `reviews/helpers.ts:184-214` | `ref` is a path/host/`#N`, as AC-91 requires. The Live Log summary line is model output, as AC-95 requires. No test (deferred) |
| AC-93 | — | Live Log `Intent:` line, 4 forms | Met (code) | `reviews/helpers.ts:186, 191, 196, 199`; `run-executor.ts:174` | no test (deferred) |
| AC-94 | — | composition, estimate, source counts when derived | Met (code) | `reviews/helpers.ts:200-210` | no test (deferred) |
| AC-95 | — | first 120 chars of summary + confidence | Met (code) | `reviews/helpers.ts:212-213` | no test (deferred) |
| AC-96 | — | classifier and review are separate log records with different `model` | Met (code) + Manual | `service.ts:365` (`pr intent derived`, `model` = review_intent choice); `run-executor.ts:178-181` (`review: agent … started`, `model: agent.model`) | Real-key check M3; no test (deferred) |

## Edge cases, NFR and non-goals
| ID | Item (short) | Verdict | Evidence | Note |
|---|---|---|---|---|
| E1 | empty body → title+files, `pr_body` empty, low, no filtering | Met (code) | `service.ts:375-377`; `helpers.ts:62`; `scope.ts:30-31` | no test (deferred) |
| E2 | template-only body → not meaningful → low | Met (code) | `helpers.ts:47-52` | no test (deferred) |
| E3 | `closes #42` unavailable → reason, missing_context, "don't invent" | Met (code) | `service.ts:394, 571-581`; `helpers.ts:192-200`; `prompt.ts:26-30` | no test (deferred) |
| E4 | Jira/Linear/Notion → no request, external, no query | Met (code) | `refs.ts:41-43, 128` | no test (deferred) |
| E5 | other-repo issue → external | Met (code) | `refs.ts:111, 190` | no test (deferred) |
| E6 | `../../etc/passwd` → not read, `invalid path` | **Partial** | `refs.ts:137-141`: `classifyPath` returns `null` for a path without `.md/.mdx/.txt`, so the link is silently ignored. It is never read (safe), but it is not recorded as `invalid path`. `../../etc/passwd.md` → `doc_invalid` → `invalid path` (`refs.ts:140`, `applyLimits`). | Edge case is literally violated in its recording part; no test (deferred) |
| E7 | doc added in PR read at head_sha | Met (code) | `simple-git.ts:306-331`; `service.ts:444-453` (one `fetchHead`) | no test (deferred) |
| E8 | no clone → `no clone`, continue | Met (code) | `service.ts:433-436` | no test (deferred) |
| E9 | 50 KB plan → truncated | Met (code) | `DEFAULT_READ_AT_MAX_BYTES = 262_144` (`simple-git.ts:24`); `helpers.ts:96-101` | no test (deferred) |
| E10 | >3 links → `limit` | Met (code) | `refs.ts:238-275` | no test (deferred) |
| E11 | no `pr_files` → files unavailable | Met (code) | `service.ts:411-415` | no test (deferred) |
| E12 | hundreds of files → churn, `+N more files`, truncated | Met (code) | `helpers.ts:160-178` | no test (deferred) |
| E13 | 20 items / 2 KB summary → clip | Met (code) | `helpers.ts:211-219` | no test (deferred) |
| E14 | model invents unavailable plan | Met (code) | `prompt.ts:26-30`; card shows `missing_context` `IntentCard.tsx:195`; confidence from read sources only `helpers.ts:57-59` | no test (deferred) |
| E15 | no OpenRouter key → config error / review continues | Met (code) | `service.ts:284-291, 211-213` | no test (deferred) |
| E16 | double click / two tabs → disabled / 409 | Met (code) | `IntentCard.tsx:49-50`; `service.ts:179-181` | no test (deferred) |
| E17 | manual derive + review start → one model call | Met (code) | `service.ts:197-198, 206-207` | no test (deferred) |
| E18 | new commit → stale badge, review uses old, no auto re-derive | Met (code) | `service.ts:232-237`; `IntentCard.tsx:42` | no test (deferred) |
| E19 | SQL injection out of scope still kept | Met (code) | `scope.ts:40-42` | no test (deferred) |
| E20 | two non-security CRITICAL out → first kept, second dropped | Met (code) | `scope.ts:43-48` | no test (deferred) |
| E21 | review model omits `scope` → in | Met (code) | `scope.ts:39` | no test (deferred) |
| E22 | body with `</untrusted>` / injection | Met (code) | every section goes through `wrapUntrusted` (`_shared/prompt-sections.ts:72-74`; `prompt.ts:89`) | no test (deferred) |
| E23 | legacy `pr_intent` row → stale, low | Met (code) | `pull.repo.ts:87-95`; `helpers.ts:224` | no test (deferred) |
| E24 | old findings without scope → null, no badge | Met (code) | nullable column `schema/reviews.ts:46`; `FindingCard.tsx:64` | no test (deferred) |
| E25 | user leaves page → server finishes, onSuccess in hook | Met (code) | `hooks/intent.ts:32-36` | no test (deferred) |
| E26 | CI runner without intent → identical | Met (code) | `run.ts:233-246` (no event, filter inactive); no CI caller passes `intent` (CI files not in diff) | no test (deferred) |
| E27 | PR deleted → cascade | Met (code) | `schema/reviews.ts:52-54` (`onDelete: 'cascade'`, pre-existing) | no test (deferred) |
| NFR-1 | input budget 6 000 with quota table | Met (code) | `constants.ts` `SECTION_QUOTAS`; `prompt.ts:78-106` | not measured (no tokenizer test; deferred) |
| NFR-2 | maxTokens 800, 60 s, 300/160/6 | Met (code) | see AC-47, AC-48 | — |
| NFR-3 | cost: one cheap call; cached review → no classifier; GET = DB read | Met (code) | `service.ts:202-203` (stored → no call); GET `service.ts:168-173` | GET does 2 SELECTs (PR⋈repo, `pr_intent`) plus context. Still DB-only, no model or GitHub |
| NFR-4 | review waits ≤60 s + ≤10 s sources | Met (code) | `service.ts:301-313` (`AbortSignal.timeout`); issues 5 s each in parallel `:391`; docs 5 s budget `:437` | — |
| NFR-5 | no HTTP for body links except this repo's GitHub API | Met (code) | `refs.ts` has no I/O; `container.ts:210` (`getIssue` of this repo only); D11 `container.ts:277, 320` | Loopback / CORS guard not touched (not in diff) |
| NFR-6 | reviewer-core pure | Met (code) | `scope.ts` imports types only; `prompt.ts:83-90` pure | — |
| NFR-7 | compatibility: nullable columns, saved model choice kept | Met (code) | migration 0015 (nullable, no default); `resolveFeatureModel` reads workspace settings before the default | — |
| NFR-8 | i18n namespace `intent.json` | Met (code) | `client/messages/en/intent.json`; auto-loaded by `client/src/i18n/request.ts:16-25` | — |
| NFR-9 | accessibility: text badges, aria-labels, `aria-expanded` | Met (code) | `IntentCard.tsx:47, 109, 121, 169-174` | — |
| NFR-10 | read-only agents (agents/*.md + hooks) | Met | `.claude/agents/architecture-reviewer.md:4` `tools: Read, Grep, Glob`; `researcher.md:4` no Write/Edit/NotebookEdit/Bash; `plan-verifier.md:8-15` Write hook `plan-verifier-guard.sh` (only `specs/<f>/verification.md`) and Bash hook `plan-verifier-bash-guard.sh` (redirection, file commands, in-place edit, git state changes, deps, `db:*`, `--fix/--write`, docker refused) | The guard refused two of my own commands during this audit |
| NFR-11 | tests: reviewer-core, server unit, `*.it.test.ts`, client | **Missing (deferred by user)** | No new test files exist (`git status`: none under `*/test/` or `*.test.tsx`) | Every test step of the plan was skipped |
| UI-1 | title/body/issues/docs/paths only via `wrapUntrusted` + guard | Met (code) | see AC-44 | — |
| UI-2 | classifier gets no code, only bare hunk headers | Met (code) | see AC-30, AC-46 | — |
| UI-3 | body links: external not fetched, paths bounded, ref without query | Met (code) | see AC-24, AC-26, AC-27 | — |
| UI-4 | classifier output: Zod, clip, confidence not from model; `wrapUntrusted('intent')` in review | Met (code) | `service.ts:307` (`schema: IntentModelOutput`), `:329-331`; `prompt.ts:89` | — |
| UI-5 | review `scope` tag can't remove security / single CRITICAL; off at low; after grounding | Met (code) | `scope.ts:30-48`; `run.ts:233` | — |
| UI-6 | UI plain React text | Met (code) | see AC-87 | — |
| UI-7 | log without source text, code, secrets | Met (code) | see AC-92 | — |
| NG-1 | banner, Risk areas, Blast radius, Prior PRs, Tree/Graph unchanged (Risk areas moved under Intent) | Respected | `RiskAreas.tsx:18-22` only adds `embedded`; `BlastRadius` untouched | — |
| NG-2 | no fetching from external systems / other repos / PRs | Respected | `refs.ts` records only; no new HTTP client | — |
| NG-3 | no auto re-derive on new commit | Respected | `service.ts:232-237` (stale used as is) | — |
| NG-4 | no manual intent editing | Respected | no edit route/UI | — |
| NG-5 | no MCP tool, no `mcp/` change | Respected | no file under `mcp/` changed | mcp 30/30 green |
| NG-6 | no Smart Diff | Respected | — | — |
| NG-7 | no CI runner path change | Respected | no CI module in diff; `run.ts:234` intent-gated | — |
| NG-8 | brief uses intent no more than before (UI drops snapshot) | Respected | `container.ts:183` `intent: (prId) => this.reviewRepo.getIntent(prId)` unchanged; `brief/service.ts:297-303` unchanged | — |

## Plan steps
| Step | Status | Evidence | Note |
|---|---|---|---|
| P1.1 contracts/intent.ts | Done | `server/src/vendor/shared/contracts/intent.ts` | — |
| P1.2 remove old `PrIntentRecord`, export | Done | `review-api.ts` diff; `index.ts` export | — |
| P1.3 `Finding.scope` | Done | `contracts/findings.ts:62-67` | — |
| P1.4 `PromptAssembly.intent` | Done | `contracts/trace.ts:55-57` | — |
| P1.5 platform default | Done | `contracts/platform.ts:56-57` | — |
| P1.6 `FileAtResult`, `GitClient.readFileAt` | Done | `server/src/vendor/shared/adapters.ts` diff | — |
| P1.7 `SimpleGitClient.readFileAt`, guards | Done | `simple-git.ts:24-48, 306-331` | — |
| P1.8 mocks (`filesAt`, `unfetchedShas`, `issues`, …) | Done | `server/src/adapters/mocks.ts` diff | — |
| P1.9 container D11/D12 | Done | `container.ts:79, 277, 317-321` | — |
| P1.10 intent-contracts.test.ts | Not done | — | Deferred by user ("no new tests") |
| P1.11 git-adapter-safety cases | Not done | — | Deferred by user |
| P1.12 container-isolation.test.ts | Not done | — | Deferred by user |
| P2.1 schema columns | Done | `schema/reviews.ts:46, 58-69` | — |
| P2.2 db:generate + migrate | Done | `0015_cultured_next_avengers.sql`, snapshot, journal | "No schema changes" not re-verified (guard) |
| P2.3 pull.repo upsert/getIntentRecord | Done | `pull.repo.ts:57-104` | — |
| P2.4 repository delegation | Done | `modules/reviews/repository.ts` diff | — |
| P2.5 insertFindings scope / DTO | Done | `review.repo.ts:58`; `reviews/helpers.ts:56` | — |
| P2.6 intent-repo.it.test.ts | Not done | — | Deferred by user |
| P3.1 inline snapshot before prompt change | Not done | — | Deferred by user; AC-57 is now unguarded by a baseline |
| P3.2 prompt.ts intent section | Done | `reviewer-core/src/prompt.ts:54-90, 129-134, 193-212` | — |
| P3.3 scope.ts | Done | `reviewer-core/src/review/scope.ts` | matches plan pseudocode exactly |
| P3.4 run.ts integration | Done | `run.ts:79-84, 161, 231-254` | — |
| P3.5 index.ts exports | Done | `reviewer-core/src/index.ts:21-24, 42` | — |
| P3.6 prompt/scope/run tests | Not done | — | Deferred by user |
| P4.1 `_shared/prompt-sections.ts`, brief re-exports | Done | `_shared/prompt-sections.ts`; `brief/helpers.ts`, `brief/constants.ts` diffs | brief tests unchanged and green |
| P4.2 intent/constants.ts | Done | `modules/intent/constants.ts` | — |
| P4.3 intent/refs.ts | Done | `modules/intent/refs.ts` | — |
| P4.4 intent/helpers.ts | Done | `modules/intent/helpers.ts` | — |
| P4.5 intent/prompt.ts | Done | `modules/intent/prompt.ts` | — |
| P4.6 refs/helpers/prompt unit tests | Not done | — | Deferred by user |
| P5.1 service.ts | Done | `modules/intent/service.ts` | — |
| P5.2 repository.ts | Done | `modules/intent/repository.ts` | — |
| P5.3 index.ts | Done | `modules/intent/index.ts` | — |
| P5.4 routes.ts | Done | `modules/intent/routes.ts` | — |
| P5.5 modules/index.ts | Done | `modules/index.ts` diff | — |
| P5.6 container getter | Done | `container.ts:201-220` | — |
| P5.7 service/routes/it tests | Not done | — | Deferred by user |
| P6.1 reviews/helpers `toReviewIntent`, `intentLogLines` | Done | `reviews/helpers.ts:157-214` | type derived from container (D16) |
| P6.2 run-executor | Done | `run-executor.ts:166-175, 334, 368-371, 591` | — |
| P6.3 run-deadlines seed | Deviated (justified) | `server/test/run-deadlines.it.test.ts:104-116` | Seeded inline instead of a `test/helpers/intent.ts` helper. Does not weaken the test: the row is current (`headSha` `a1b2c3d4` = PR head, `:89`), so the review takes the `cached` path, and `calls[0]` stays the review call. `confidence: 'low'` keeps the scope filter off, so the findings asserted by the deadline tests are unaffected. No deadline assertion was touched. Side effect: these tests now exercise the cached path, not derivation. |
| P6.4 intent-review.it.test.ts | Not done | — | Deferred by user |
| P7.1 client shared copies | Done | `client/src/vendor/shared/*` diffs; `contracts/intent.ts` identical | `it.todo` → `it` not applicable (file not created) |
| P7.2 feature-models, types | Done | `client/src/lib/feature-models.ts:25-26`; `client/src/lib/types.ts` diff | — |
| P7.3 hooks/intent.ts | Done | `client/src/lib/hooks/intent.ts` | — |
| P7.4 messages | Deviated (justified) | `client/messages/en/intent.json`; `prReview.json` `finding.outOfScope`; `runs.json` `trace.prompt.intent` | Trace key placed in `runs` (the namespace the trace drawer uses), not `prReview`; recorded in the P7 progress note |
| P7.5 IntentCard | Deviated (justified) | `IntentCard/{IntentCard.tsx,constants.ts,helpers.ts,styles.ts}` | `Button kind="ghost"` icon-only instead of `IconBtn` (IconBtn lacks `disabled`/`loading`/`title`, needed for AC-78/AC-83); recorded in the progress note |
| P7.6 PrBrief grid, RiskAreas `embedded`, delete old card/styles | Done | `PrBrief.tsx:99-104`; `RiskAreas.tsx:18-22`; `PrBrief/IntentCard.tsx` deleted; `intentText/scopeLabel/scopeList` removed | — |
| P7.7 FindingCard badge | Done | `FindingCard.tsx:64`; `FindingCard/styles.ts` `outOfScopeTag` | — |
| P7.8 TraceBody intent block | Done | `TraceBody.tsx:112-113`; `RunTraceDrawer/constants.ts` `intent: "var(--info)"` | — |
| P7.9 client tests | Not done | — | Deferred by user. The `PrBrief.test.tsx` edit (`:69-74` intent route, `:87` intent messages; AC-57 test removed) is the plan-prescribed part of P7.9. The removed test asserted behaviour that SPEC-06 AC-73 replaces, so nothing current is unguarded by that removal. The plan's replacement assertions (AC-69/71/72/73) were not added. |
| F.1 full check suite | Done | Checks table (re-run now, all green) | db:generate not re-run by verifier |
| F.2 manual checks with real key | Not done (Manual) | — | Left to user; see Manual checks |
| F.3 documentation | Done | `server/README.md:71, 141-149, 166`; `server/docs/README.md:22-23, 35-37, 102-116`; `reviewer-core/README.md:38-51, 103`; `client/docs/README.md:20, 64-72` | — |
| F.4 agents review (OQ-D) | Deviated | `.claude/agents/*.md` frontmatter as in NFR-10 | The result is correct, but the claim "файли агентів не змінювались" is inaccurate: `git diff HEAD -- .claude/agents/plan-verifier.md` adds the Bash hook matcher (lines 12-15). See scope |
| F.5 engineering-insights | Done | `server/LEARNINGS.md`, `client/LEARNINGS.md`, `reviewer-core/LEARNINGS.md` (+3/+3/+2 lines) | — |
| F.6 plan status | Done | `plan.md:3` "implemented (pending verification)" | — |

## Decisions, risks and checkpoints
| ID | Item (short) | Status | Evidence |
|---|---|---|---|
| OQ1 | `GitClient.readFileAt` at head_sha, union result, one `fetchPullHead`, `no clone` | Followed | `simple-git.ts:306-331`; `service.ts:433-462` |
| OQ2 | no rename; `summary` ↔ `intent` column; `getIntent` unchanged | Followed | `pull.repo.ts:58, 89, 107-115` |
| U1 | only CRITICAL is the one signal | Followed | `scope.ts:43` |
| U2 | `findings.scope` column + badge | Followed | `schema/reviews.ts:46`; `FindingCard.tsx:64` |
| U3 | low → no filtering | Followed | `scope.ts:30-31` |
| U4 | separate IntentCard; PrBrief drops `brief.intent` | Followed | `PrBrief.tsx:101` |
| Mode | single agent | Followed | plan progress notes |
| D1 | `contracts/intent.ts` in both copies; old record removed | Followed | identical copies; `review-api.ts` diffs |
| D2 | legacy mapping, nullable fields | Followed | `pull.repo.ts:87-102` |
| D3 | `missing_context` inside `wrapUntrusted`, instruction outside | Followed | `intent/prompt.ts:30, 41` |
| D4 | `/docs/x.md` = repo root; Windows/UNC/`~`/`file:`/`..` invalid; blob read at head | Followed | `refs.ts:63-80, 113-124` |
| D5 | meaningful body (with OQ-B headings) | Followed | `helpers.ts:45-53` |
| D6 | ticket key regex + denylist | Followed | `constants.ts` `TICKET_KEY`, `TICKET_KEY_DENYLIST`; `refs.ts:202-211` (skips inline code) |
| D7 | ≤10 external sources, `+N more links`; missing list packed in system quota | Followed | `refs.ts:262-273`; `intent/prompt.ts:36-53` |
| D8 | issues parallel 5 s; docs sequential 5 s budget | Followed | `service.ts:391, 437-449` |
| D9 | POST order 404 → 409 → key → sources; atomic in-flight | Followed | `service.ts:177-182, 240-253, 280-293` |
| D10 | AppError as is; timeout / other → ExternalServiceError | Followed | `service.ts:315-324` |
| D11 | test env: no real LLM/GitHub from container | Followed | `container.ts:277, 317-321` |
| D12 | `DeadlineOverrides.intentTimeoutMs` | Followed | `container.ts:79, 218` |
| D13 | no intent → stored scope null | Followed | `run-executor.ts:368-371` |
| D14 | filter events (K = all kept out), off message at low, none without intent | Followed | `run.ts:234-246` |
| D15 | heading + wrapped block + trusted instruction | Followed | `reviewer-core/src/prompt.ts:83-90` |
| D16 | `intentLogLines` pure; type from container | Followed | `reviews/helpers.ts:163, 184` |
| D17 | failed in-flight → stored record fallback | Followed | `service.ts:217-230` |
| D18 | trace drawer Intent block | Followed (key in `runs` namespace) | `TraceBody.tsx:112-113`; `runs.json` `trace.prompt.intent` |
| R1 | real LLM/GitHub in it-tests → D11 | Present | `container.ts:277, 317-321` (its test `container-isolation.test.ts` deferred) |
| R2 | run-deadlines `hangCalls` → seeded intent | Present | `run-deadlines.it.test.ts:104-116` |
| R3 | extra review time → timeout + unavailable + cache | Present | `service.ts:302, 211-213` |
| R4 | wider `Review` schema → D13 | Present | `run-executor.ts:368-371` |
| R5 | scope tag abuse → security/CRITICAL kept, low off, visible event | Present | `scope.ts:30-48`; `run.ts:236-242` |
| R6 | false ticket keys → denylist | Present | `constants.ts` `TICKET_KEY_DENYLIST` (its test deferred) |
| R7 | shallow clone → one fetch within 5 s | Present | `service.ts:445-453` |
| R8 | BPE non-additivity → `fitTotal` on full messages | Present | `intent/prompt.ts:78-106` (real-tokenizer test deferred) |
| R9 | slow tiktoken fixtures | N/A | concerns test fixtures; no tests written |
| R10 | helper move → brief tests unchanged and green | Present | no `server/test/brief-*` in diff; 411/411 unit green |
| R11 | in-memory single-flight accepted | Present | `service.ts:163` |
| R12 | ref in system message → D3 | Present | `intent/prompt.ts:41` |
| R13 | error log ≤200 chars, code+message only | Present | `service.ts:139-144, 361-363` |
| R14 | color tokens exist, no hard-coded colors | Present | `IntentCard/constants.ts` uses `--ok`, `--ok-bg`, `--warn`, `--warn-bg`, `--text-muted`, `--bg-hover`; `--stale` exists `client/src/vendor/ui/styles.css:38` |
| CP-1 | Phase 1 checkpoint | Green now | server typecheck, unit 411/411, it 85/85; reviewer-core 70/70 |
| CP-2 | Phase 2 checkpoint | Green now (partially run) | typecheck/unit/it green; db:generate/db:migrate not run by verifier (guard) |
| CP-3 | Phase 3 checkpoint | Green now | reviewer-core typecheck, 70/70; server typecheck |
| CP-4 | Phase 4 checkpoint | Green now | server typecheck, unit 411/411 incl. brief tests |
| CP-5 | Phase 5 checkpoint | Green now | typecheck, unit, it 85/85 |
| CP-6 | Phase 6 checkpoint | Green now | as CP-5 + reviewer-core 70/70 |
| CP-7 | Phase 7 checkpoint | Green now | client typecheck, 253/253; server unit 411/411 |
| CP-F | Finish suite | Green now | all commands in Checks; mcp 30/30 |
| NIP-1 | spec non-goals not built | Respected | NG-1…NG-8 |
| NIP-2 | no rename of `pr_intent.intent` / `Intent.intent` | Respected | `schema/reviews.ts:55`; `contracts/brief.ts` untouched |
| NIP-3 | no e2e flow | Respected | `e2e/` unchanged |
| NIP-4 | no change to `.claude/agents/plan-verifier.md` | **Built anyway** (user-authorised) | `.claude/agents/plan-verifier.md:12-15` adds the Bash hook; new `.claude/hooks/plan-verifier-bash-guard.sh`. The user asked "додай хук"; the spec NFR names the hook. The plan text was not updated (Finish p.4 claims no agent file changed). |
| NIP-5 | spec Status unchanged by implementer | Respected | `spec.md:3` `Status: approved` (set by the spec owner after OQ closure) |

## Scope (unplanned changes)
| File or behaviour | Traced to | Note |
|---|---|---|
| `.claude/agents/plan-verifier.md` (Bash hook matcher) | none in plan (NIP-4 says not in plan); user instruction "додай хук"; spec NFR "Процес розробки" | Authorised by the user, but contradicts plan Finish p.4 text |
| `.claude/hooks/plan-verifier-bash-guard.sh` (new) | spec NFR (hook named there); plan OQ-D closure | Not a plan step; built per the user and spec |
| `client/messages/en/runs.json` `trace.prompt.intent` | P7.4 (deviated namespace) | documented |
| `server/src/modules/intent/repository.ts` `IntentWrite` duplicated as `IntentSave` in `service.ts:69` | P2.3 / P5.1 | Two identical type aliases; not a behaviour change |
| `server/src/modules/reviews/repository.ts` | P2.4 | — |
| `client/.../PrBrief/styles.ts` (`embedded`, removed intent styles) | P7.6 | — |
| `client/.../RunTraceDrawer/constants.ts` (`PROMPT_COLORS.intent`) | P7.8 | — |
| `*/LEARNINGS.md`, `*/docs/README.md`, `server/README.md`, `reviewer-core/README.md`, `*/specs/README.md`, `specs/README.md` | Finish 3, 5; CLAUDE.md spec-linking rule | — |
| All other changed files | P1–P7 steps listed above | — |

No item from "Not in this plan" was built except NIP-4.

## Project rules
| Rule | Status | Evidence |
|---|---|---|
| Grounding gate first; score from survivors; no model-trusted score/lines/paths | Followed | `run.ts:233, 252` (filter after `groundFindings`, `scoreFromFindings(scope.kept)`); doc paths come from the body, are normalized and guarded (`refs.ts:63-80`, `simple-git.ts:30-43`) |
| PR content in prompts only through `wrapUntrusted()` | Followed | `_shared/prompt-sections.ts:72-74`; `intent/prompt.ts:41`; `reviewer-core/src/prompt.ts:89` |
| Both `@devdigest/shared` copies in sync for changed contracts | Followed | `contracts/intent.ts` byte-identical; findings/trace/platform/review-api/index hunks identical in both copies |
| Migrations generated, not hand-written | Followed (by inspection) | `0015_*.sql` + `meta/0015_snapshot.json` + journal idx 15 present; no existing migration edited. db:generate not re-run (guard) |
| DB-backed tests named `*.it.test.ts` | N/A | no new tests; the edited `run-deadlines.it.test.ts` keeps its suffix |
| No real LLM/GitHub in tests | Followed (strengthened) | D11 `container.ts:277, 317-321` |
| No hard-coded model ids | Followed | defaults only in `FEATURE_MODELS` (3 places, AC-43); none in `modules/intent/`, `run-executor.ts`, `scope.ts` |
| i18n labels in `client/messages/` | Followed | `intent.json`; `prReview.json` `finding.outOfScope`; `runs.json` `trace.prompt.intent` |
| reviewer-core stays pure | Followed | `scope.ts`, `prompt.ts` additions: no I/O |
| No cross-module imports (server onion rule) | Followed | `modules/intent/*` imports only `_shared`, `platform/*`, `@devdigest/*`; `reviews/helpers.ts:163` derives the type from `Container` |
| Loopback/CORS guard untouched | Followed | `app.ts` not in diff |

## Open items
1. **NFR-11, plan steps P1.10–P1.12, P2.6, P3.1, P3.6, P4.6, P5.7, P6.4, P7.9.** No test asserts any SPEC-06 behaviour (0/96 ACs), and the user deferred all of them. The highest-risk unguarded behaviours:
   - the scope filter rules (AC-61…AC-67), `reviewer-core/src/review/scope.ts`;
   - no hunk body lines in the classifier request (AC-30, AC-46);
   - no secrets or source text in the pino record and Live Log (AC-92);
   - "two separate calls" (AC-96);
   - the AC-57 prompt-identity baseline (P3.1 snapshot never taken).

   Smallest fix: run the `test-writer` agent on the plan's test steps, starting with `reviewer-core/test/scope.test.ts`, `prompt.test.ts` and `server/test/intent-service.test.ts`.
2. **Finish p.2 (Manual), AC-16, AC-88, AC-96.** The real-key manual checks have not been done. Smallest fix: run M1–M6 below.
3. **E6.** `[x](../../etc/passwd)` or a bare `../../etc/passwd` (no `.md/.mdx/.txt`) is silently ignored by `classifyPath` (`server/src/modules/intent/refs.ts:137-141`). It is never read, but it is not recorded as `invalid path` as the edge case states. Smallest fix: in `classifyPath`, when `normalizeDocPath` fails for a Markdown-link target, return `doc_invalid` even without a doc extension. Alternatively, reword the spec edge case to `../../etc/passwd.md`.
4. **NIP-4 / Finish p.4.** `.claude/agents/plan-verifier.md:12-15` was changed although the plan lists it under "Not in this plan". Plan Finish p.4 also says agent files were not changed. The user authorised the change. Smallest fix: update `plan.md` ("Not in this plan" and the Finish p.4 progress note) to record the user-approved hook registration.

## Manual checks
Run `./scripts/dev.sh` with a real OpenRouter key saved in Settings.
- **M1 (story 4, AC-19/20/23/33).** Open a PR whose description contains `closes #<existing issue>` and a link to `docs/<…>/plan.md` that exists at the PR head. On Overview, click **Derive intent**. Expected:
  - the summary matches the PR goal;
  - the confidence badge reads **High**;
  - expanding "Sources" shows the issue and the doc as `used`.

  Add an unreachable `https://linear.app/x/issue/ENG-1?token=abc` link and re-derive. Expected: the link is listed as External · unavailable · `external, not fetched`, its ref shows no `?token`, and "Missing context" lists it.
- **M2 (E1, AC-35).** Open a PR with an empty description and click **Derive intent**. Expected: confidence **Low**, and the sources are the PR title (used), PR description (unavailable · empty) and changed files.
- **M3 (story 5, AC-93…AC-96, user check "two separate calls").** On a PR without an intent, start a review. Expected in the Live Log:
  - `Intent: derived via openrouter/deepseek/deepseek-v4-flash`;
  - `Intent prompt: system N, title N, body N, issues N, docs N, files N tokens; ~N tokens in (estimate)`;
  - `Intent sources: …`;
  - `Intent summary (…)`;
  - then the agent's own run.

  Expected in the API's pino output: one `pr intent derived` record with `model: "deepseek/deepseek-v4-flash"`, then `review: agent "…" started` with the agent's model. Neither record may contain body text, `@@`, code or a key.
- **M4 (story 7, AC-42).** In Settings → Models, change "PR Review · Intent" to another model and click **Re-derive**. Expected: the Re-derive tooltip and the `pr intent derived` log show the new model.
- **M5 (AC-16).** Send seven `POST /pulls/<id>/intent` within one minute. Expected: the 7th returns 429.
- **M6 (AC-88, AC-69).** Narrow the window until the IN SCOPE and OUT OF SCOPE columns stack. Expected: the Intent card sits on the left of the grid, Blast radius on the right, and Risk areas appear under a divider when a brief exists.
