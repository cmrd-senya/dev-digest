# PR Brief: verification report

Date: 2026-12-13 · Branch: feature/pr-brief @ 7d53447 · Spec: [spec.md](./spec.md) · Plan: [plan.md](./plan.md)

Diff base: `git diff L05-lab...HEAD` (3 commits: 7bf3299, ff9e139, 7d53447).

## Verdict

**PASS** (all P1 Met; all P2 and P3 Met as well)

Every one of the 77 acceptance criteria has implementing code, and all but one have a
test. AC-69 is a code-review check, as the plan states. The guarantees the caller asked
about hold in the code:
- Only `@@` header ranges reach the model (`hunkRanges` reads nothing else).
- Each generation makes exactly one `completeStructured` call, and it is logged in
  `finally`.
- The 8 000-token cap is measured over the complete submitted system + user messages,
  and a full-budget fixture with the real tokenizer tests it.
- Every PR- or repo-derived section goes through the single `renderSection` →
  `wrapUntrusted` path, with fixed labels.
- Grounding uses exact paths against `pr_files` and Blast callers, and checks lines
  against hunk ranges and caller lines.
- The model comes from `resolveFeatureModel(..., 'risk_brief')`, and no model id
  literal exists in `modules/brief`.
- Cache and stale are keyed on `pull_requests.head_sha`, re-read after the save.
- The two `brief.ts` contract copies are byte-identical.
- The Overview → Files changed navigation opens and scrolls the file and line.

The remaining items are behaviour confirmed only in a running browser or against the
real rate limiter (Manual checks), plus minor notes. None of them blocks the verdict.

## Checks

| Command | Result |
|---|---|
| `cd server && pnpm typecheck` | pass (exit 0) |
| `cd server && pnpm exec vitest run --exclude '**/*.it.test.ts'` | pass: 37 files / 393 tests (brief-helpers 32, brief-service 29, brief-prompt 7, brief-contracts 3, brief-routes 1, context-service 14) |
| `cd server && pnpm exec vitest run .it.test` (Docker available) | pass: 13 files / 78 tests, 0 skipped (`brief.it.test.ts` 11, `context.it.test.ts` 11) |
| `cd server && pnpm db:generate` | "No schema changes, nothing to migrate" |
| `cd client && pnpm typecheck` | pass (exit 0) |
| `cd client && pnpm test` | pass: 47 files / 254 tests |
| `cd reviewer-core && npm run typecheck` | pass (exit 0) |
| `cd reviewer-core && npm test` | pass: 3 files / 27 tests |
| `diff server/src/vendor/shared/contracts/brief.ts client/src/vendor/shared/contracts/brief.ts` | identical (whole file) |
| `pnpm db:migrate` | not run, by instruction (dev DB untouched); not needed, no schema change |
| Manual 429 check (AC-11) and browser checks | not run: they need `./scripts/dev.sh` and a real key (see Manual checks) |

## Requirements

Paths are relative to the repo root. `S/` = `server/src/modules/brief/`,
`C/` = `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/_components/PrBrief/`.

| ID | Pri | Requirement (short) | Verdict | Evidence | Note |
|---|---|---|---|---|---|
| AC-1 | P1 | GET returns stored brief, no model | Met | `S/service.ts:137-148`; `brief.it.test.ts:140` | `llm.calls` stays 0 |
| AC-2 | P1 | GET without brief → `brief: null` | Met | `S/service.ts:141-147`; `brief.it.test.ts:99`, `brief-service.test.ts:474` | |
| AC-3 | P1 | 404 unknown / other workspace | Met | `S/repository.ts:174-192` (workspace-scoped join); `brief.it.test.ts:151` | GET + POST, foreign workspace |
| AC-4 | P1 | synchronous POST returns brief | Met | `S/routes.ts:155-162`, `S/service.ts:150-164`; `brief.it.test.ts:107` | see rule-tension note |
| AC-5 | P1 | save, replace previous | Met | `S/repository.ts:199-204` upsert; `brief.it.test.ts:107` (2 POSTs) | |
| AC-6 | P1 | `head_sha`, `generated_at`, `model` | Met | `S/service.ts:245-249`; `brief-service.test.ts:180` | |
| AC-7 | P1 | failure keeps row, error envelope | Met | `S/service.ts:222-225` (no save on throw); `brief.it.test.ts:195` | |
| AC-8 | P1 | no key → Settings message, no call | Met | `S/service.ts:189-199` (before gathering); `brief-service.test.ts:277`, `brief.it.test.ts:184` | no GitHub call either |
| AC-9 | P1 | no `pr_files` → 409, no call | Met | `S/service.ts:153-154`; `brief.it.test.ts:173` | |
| AC-10 | P1 | `brief_in_progress` 409 | Met | `S/service.ts:155-163` (in-memory `Set`); `brief.it.test.ts:207`, `brief-service.test.ts:312` | single-process by design (plan CMR-8) |
| AC-11 | P1 | own tighter `config.rateLimit` | Met | `S/routes.ts:157`, `S/constants.ts:128` (5/min vs global 120); `brief-routes.test.ts` | real 429 is a Manual check |
| AC-12 | P1 | invalid stored JSON → null + warn | Met | `S/service.ts:142-146`; `brief.it.test.ts:222`, `brief-service.test.ts:479` | |
| AC-13 | P2 | `stale` + `current_head_sha` | Met | `S/helpers.ts:490-492`, `S/service.ts:147,263-264`; `brief.it.test.ts:232,243` | head re-read after save |
| AC-14 | P1 | `PrBriefResponse` as 200 schema | Met | `S/routes.ts:148,157`; `brief.it.test.ts:107` | |
| AC-15 | P1 | gather all listed sources | Met | `S/service.ts:279-329`, `:339-360`; `brief-service.test.ts:195` | |
| AC-16 | P1 | only hunk headers, never code | Met | `S/helpers.ts:59-74` (regex reads header numbers only), `:195-199`; `brief-prompt.test.ts:107`, `brief-helpers.test.ts:96` | header trailing context text is also not sent |
| AC-17 | P1 | Blast via same service; summary, degraded, symbols, callers | Met | `platform/container.ts` `blast.forPull` = route's `container.blast.forPull`; `S/helpers.ts:239-289`; `brief-helpers.test.ts:201` | |
| AC-18 | P1 | findings title/severity/file/line, no dismissed | Met | `S/helpers.ts:310-323`; `brief-helpers.test.ts:247` | |
| AC-19 | P1 | docs = any agent ∪ enabled skills, dedup, sorted, `readContainedFile` | Met | `context/repository.ts` `repoDocPaths`, `context/service.ts` `buildRepoDocs`; `context-service.test.ts`, `context.it.test.ts` | container wires `readFile: readContainedFile` |
| AC-20 | P1 | one best-effort issue fetch | Met | `S/service.ts:291-301` (`withTimeout` 5 s); `brief-service.test.ts` | no call when the body has no closing-keyword ref (plan Q2) |
| AC-21 | P1 | missing source → continue + `missing_sources` | Met | `S/service.ts:279-329`; `brief-service.test.ts:221,250,381-386`, `brief.it.test.ts:107` | findings rule = final filtered list empty |
| AC-22 | P1 | `smart_diff` always missing | Met | `S/service.ts:281`; `brief-service.test.ts:195` | |
| AC-23 | P1 | missing list sent to model | Met | `S/prompt.ts:42`; `brief-prompt.test.ts:65` | trusted enum, unwrapped |
| AC-24 | P1 | section quotas, total ≤ 8 000 | Met | `S/constants.ts:61-70`, `S/helpers.ts:399-423`, `S/service.ts:399`; `brief-helpers.test.ts:287,341,351`, `brief-service.test.ts:352`, `brief-prompt.test.ts:60` | counted over the exact recorded messages |
| AC-25 | P1 | text truncation + marker | Met | `S/helpers.ts:124-139`; `brief-helpers.test.ts:128,135` | |
| AC-26 | P1 | files by churn, `+N more files, +X −Y` | Met | `S/helpers.ts:189-218`; `brief-helpers.test.ts:151,166,180` | |
| AC-27 | P1 | callers in report order, omitted count | Met | `S/helpers.ts:274-288`; `brief-helpers.test.ts:211` | |
| AC-28 | P1 | docs dropped from the end | Met | `S/helpers.ts:357-384`; `brief-helpers.test.ts:269` | |
| AC-29 | P2 | whole-section drop order | Met | `S/constants.ts:103`, `S/helpers.ts:410-415`; `brief-helpers.test.ts:360,383` | |
| AC-30 | P2 | `input_tokens` | Met | `S/service.ts:206,258,371-401`; `brief-service.test.ts:405` | |
| AC-31 | P1 | exactly one `completeStructured` | Met | `S/service.ts:213-221`; `brief-service.test.ts:168`, `brief.it.test.ts:119,136` | |
| AC-32 | P1 | model from `risk_brief`, no literal | Met | `platform/container.ts` `resolveFeatureModel(this, ws, 'risk_brief')`; grep finds no model id in `S/`; `brief-service.test.ts:168` | |
| AC-33 | P1 | `wrapUntrusted` + guard | Met | `S/helpers.ts:95-97` (only text producer), `S/prompt.ts:14-15`; `brief-prompt.test.ts:74-105`, `brief-service.test.ts:340` | `</untrusted>` injection escaped; fixed labels |
| AC-34 | P1 | timeout 60 s, maxTokens 1 500 | Met | `S/constants.ts:119-120`, `S/service.ts:219-220`; `brief-service.test.ts:168` | |
| AC-35 | P2 | one log line, success or failure | Met | `S/service.ts:174-185,265-275`; `brief-service.test.ts:432,453` | requests rejected before generation (404/409) get no line (note 2) |
| AC-36 | P2 | `usage`, null cost | Met | `S/service.ts:257`; `brief-service.test.ts:418` | |
| AC-37 | P1 | path normalization | Met | `S/helpers.ts:53-57`; `brief-helpers.test.ts` | |
| AC-38 | P1 | exact, case-sensitive match | Met | `S/helpers.ts:449`; `brief-helpers.test.ts` (case, `a/` prefix) | |
| AC-39 | P1 | degraded → `pr_files` only | Met | `S/service.ts:234-241`; `brief-helpers.test.ts:429`, `brief-service.test.ts:267` | |
| AC-40 | P1 | ungrounded refs removed | Met | `S/helpers.ts:454` | |
| AC-41 | P1 | risk without refs dropped | Met | `S/helpers.ts:455-458`; `brief-service.test.ts:257` | |
| AC-42 | P1 | ungrounded focus item dropped | Met | `S/helpers.ts:470-474`; `brief-service.test.ts:257` | |
| AC-43 | P1 | line in hunk or caller line | Met | `S/helpers.ts:475-478`; `brief-helpers.test.ts` | |
| AC-44 | P1 | otherwise `line: null` | Met | `S/helpers.ts:478`, `:62-63` (null patch → no ranges); `brief-helpers.test.ts:93` | |
| AC-45 | P1 | ≤ 6 risks, ≤ 8 focus, model order | Met | `S/helpers.ts:481-486` (cap after grounding) | |
| AC-46 | P1 | text clipping | Met | `S/helpers.ts:428-431,461-462,478,482`; `brief-helpers.test.ts:459` | |
| AC-47 | P2 | `dropped` counts | Met | `S/helpers.ts:450-473`, `S/service.ts:255`; `brief-service.test.ts:427` | |
| AC-48 | P1 | section above Description | Met | `OverviewTab.tsx` renders `PrBrief` first; `PrBrief.test.tsx:342` | |
| AC-49 | P1 | empty state + Generate | Met | `C/PrBrief.tsx:76-84`; `PrBrief.test.tsx:103` | |
| AC-50 | P1 | POST, cache update in hook | Met | `client/src/lib/hooks/brief.ts` `onSuccess`; `PrBrief.test.tsx:116` | |
| AC-51 | P1 | buttons disabled + loading | Met | `C/PrBrief.tsx:80`, `C/BriefBanner.tsx` refresh/regenerate; `PrBrief.test.tsx:127` | |
| AC-52 | P3 | skeleton | Met | `C/BriefSkeleton.tsx`, `C/PrBrief.tsx:85`; `PrBrief.test.tsx:291` | |
| AC-53 | P1 | inline error + Retry, old brief kept | Met | `C/PrBrief.tsx:68-75`, `providers.tsx` `meta.inlineError`; `PrBrief.test.tsx:151`, `providers.test.tsx` | |
| AC-54 | P1 | GET error inline + Retry | Met | `C/PrBrief.tsx:61-67`; `PrBrief.test.tsx:165` | |
| AC-55 | P1 | summary, refresh, time · model | Met | `C/BriefBanner.tsx`; `PrBrief.test.tsx:174` | |
| AC-56 | P1 | "Generated without: …" | Met | `C/BriefBanner.tsx` `missing.label`; `PrBrief.test.tsx:174` | |
| AC-57 | P1 | Intent card when present | Met | `C/PrBrief.tsx:100`, `C/IntentCard.tsx`; `PrBrief.test.tsx:181` | |
| AC-58 | P1 | risk title, first file, severity colour | Met | `C/RiskAreas.tsx`, `C/constants.ts` `SEVERITY_TONE`; `PrBrief.test.tsx:197` | sr-only severity label |
| AC-59 | P1 | icon by kind, warning default | Met | `C/constants.ts` `RISK_ICONS`, `C/helpers.ts` `riskIcon`; `PrBrief/helpers.test.ts:37` | |
| AC-60 | P1 | `noRisks` | Met | `C/RiskAreas.tsx`; `PrBrief.test.tsx:205` | |
| AC-61 | P3 | expand explanation | Met | `C/RiskAreas.tsx` disclosure button; `PrBrief.test.tsx:303` | |
| AC-62 | P1 | `BlastRadius` unchanged, right column | Met | `C/PrBrief.tsx:54,97-107`; no diff in `BlastRadius/`; `PrBrief.test.tsx:212` | rendered once (removed from OverviewTab) |
| AC-63 | P1 | `file:line — reason`, count | Met | `C/ReviewFocus.tsx`; `PrBrief.test.tsx:217` | |
| AC-64 | P1 | "Nothing specific to read first" | Met | `C/ReviewFocus.tsx`, `brief.json` `focus.empty`; `PrBrief.test.tsx:205` | |
| AC-65 | P2 | stale badge + Regenerate | Met | `C/BriefBanner.tsx`; `PrBrief.test.tsx:248` | |
| AC-66 | P2 | dropped note | Met | `C/BriefBanner.tsx`; `PrBrief.test.tsx:265` | |
| AC-67 | P2 | cost and tokens | Met | `C/BriefBanner.tsx` `formatUsd`/`formatTokenPair`; `PrBrief.test.tsx:276` | |
| AC-68 | P3 | verdict + lowest score | Met | `C/helpers.ts` `reviewHeadline`, `C/BriefBanner.tsx`; `PrBrief/helpers.test.ts:60`, `PrBrief.test.tsx:319` | |
| AC-69 | P3 | strings from `brief.json` | Met | every `PrBrief/*` and `DiffTab` note uses `useTranslations("brief")`; no English literals found | code-review check, no dedicated test |
| AC-70 | P1 | model text as plain React text | Met | no `dangerouslySetInnerHTML`/Markdown in `C/` or `VerdictBanner`; `PrBrief.test.tsx:241` | |
| AC-71 | P1 | click → `?tab=diff&file=&line=` | Met | `C/helpers.ts` `focusTarget`, `C/ReviewFocus.tsx`; `PrBrief/helpers.test.ts:13,19`, `PrBrief.test.tsx:217` | real click is a Manual check |
| AC-72 | P1 | open + scroll `FileCard` | Met | `page.tsx` `readFocus`, `DiffTab.tsx`, `DiffViewer.tsx`, `FileCard.tsx` effects; `DiffViewer.test.tsx` | real scroll is a Manual check |
| AC-73 | P2 | scroll to + highlight line | Met | `FileCard.tsx`, `CodeLine.tsx` `data-new-line`; `DiffViewer.test.tsx` (incl. rerender with new line) | |
| AC-74 | P1 | blast-only → GitHub new tab | Met | `C/helpers.ts` `focusTarget` `githubBlobUrl`; `PrBrief/helpers.test.ts:25`, `PrBrief.test.tsx:217` | |
| AC-75 | P3 | "File not in this PR's diff" | Met | `DiffTab.tsx`; `DiffTab.test.tsx:32` | |
| AC-76 | P3 | risk click → diff | Met | `C/RiskAreas.tsx` `RiskFile`; `PrBrief.test.tsx:313` | the file path navigates; the title toggles the explanation (note 3) |
| AC-77 | P1 | focusable items, tooltip on path | Met | `C/ReviewFocus.tsx` (`Link`/`a`, `title={item.file}`), `C/styles.ts` ellipsis; `PrBrief.test.tsx:217` | |

## Plan steps

| Step | Status | Note |
|---|---|---|
| Phase 1 contracts + mocks | done | contracts byte-identical; `@deprecated` on `PrBrief`; mocks add `structuredError`, `structuredGate`, `issueError` |
| Phase 2 helpers + prompt | done | `renderSection` is the only text producer (D-b) |
| Phase 3 service, repo, routes, wiring | done | ports, container getter, `modules/index.ts` entry, `ContextService.buildRepoDocs`, `repoDocPaths` |
| Phase 4 client hook + block | done | `makeQueryClient` was extracted in `providers.tsx` so it can be tested; justified |
| Phase 5 Files changed navigation | done | |
| Phase 6 P2 | done | |
| Phase 7 P3 | done | |
| Finish 1 full suite | done | reproduced above |
| Finish 2 manual checks | not verified | no evidence they were run; listed below |
| Finish 3 docs | done | `server/README.md`, `server/docs/README.md`, `client/docs/README.md`, package `specs/README.md` links |
| Finish 4 engineering-insights | done | `server/LEARNINGS.md` +3, `client/LEARNINGS.md` +4 |
| Finish 5 plan status | done | spec Status left `draft` (owner's call) |

The diff contains files the plan does not mention:
- `PrBrief/styles.ts`, `DiffTab/styles.ts` and `specs/pr-brief/cross-model-review.md`: expected supporting files.
- `.claude/agents/{plan-verifier,run-plan}.md` and `.claude/hooks/*`: these come from commit 7bf3299 (the SDD pipeline), which is also on this branch above `L05-lab`. They are not part of the feature.

## Project rules

| Rule | Status | Evidence |
|---|---|---|
| Grounding gate; no model-trusted paths/lines | ok | `S/helpers.ts:448-487`; only grounded paths and verified lines persist |
| `wrapUntrusted()` for PR/repo content | ok | `S/helpers.ts:95-97` single path; fixed labels; tests inject `</untrusted>` in title, path, caller, symbol, finding, doc |
| Both `@devdigest/shared` copies in sync | ok | `diff` of `contracts/brief.ts`: identical |
| Migrations generated, not hand-written | ok | no change under `server/src/db/`; `db:generate` reports no changes |
| `*.it.test.ts` naming for DB tests | ok | `brief.it.test.ts`, `context.it.test.ts`; unit tests use fakes / bare Fastify |
| No real LLM/GitHub in tests | ok | `MockLLMProvider` / `MockGitHubClient` overrides; the AC-8 test fails at key lookup before any network |
| No hard-coded model ids | ok | grep for model names in `S/`: none |
| i18n labels in `client/messages/` | ok | `client/messages/en/brief.json` |
| No cross-module imports | ok | `S/` imports only `_shared`, `platform`, `db`; facts come through container ports |
| POST with LLM has own `rateLimit` | ok | `S/routes.ts:157` |
| Long work in background, return ids (`server/CLAUDE.md`) | rule tension (not a failure) | spec AC-4 explicitly requires a synchronous POST that returns the brief. It is bounded by one 60 s model call, a 5 s issue fetch, the in-flight guard and 5 req/min |
| `reviewer-core` unchanged | ok | no diff under `reviewer-core/`; its tests pass |

## Open items

None blocks the verdict. Ordered by severity:

1. **Manual confirmations are not done** (AC-11 429, AC-71/72/73 in a real browser, Finish 2). Smallest fix: run the Manual checks below.
2. **AC-35 scope.** Requests rejected before generation starts (404, 409 no files, 409 `brief_in_progress`) emit no brief log line. This is consistent with "when a generation finished", but if a line is wanted for them, log in `generate()` before rethrowing.
3. **AC-76 interpretation.** Clicking the risk title expands the explanation (AC-61). Only the file path under it navigates to Files changed. If the whole row should navigate, the spec needs to settle the conflict with AC-61; otherwise no change.
4. **AC-20 narrowing (plan Q2).** No GitHub call is made unless the body has a closing-keyword `#N`. This is a recorded plan decision; no change needed unless the spec owner wants a bare `#N` fallback.
5. **`enforceTotalBudget` has no hard stop.** After the drops and three body shrinks it returns even if still over budget (`S/helpers.ts:417-422`). With the bounded sections the worst case is about 6.3k tokens, so this is unreachable today. Smallest fix: throw or log a warning if `total > budget` after the loop, as a guard against future quota changes.
6. **Findings tie order.** `reviewsForPull` loads findings without `ORDER BY` (`reviews/repository/review.repo.ts`), so the "then stored order" tie-break within one severity depends on the DB. Smallest fix: order findings by `startLine` or id in the brief's `latestFindings` input.
7. **Rule tension:** synchronous POST against the `server/CLAUDE.md` background-work rule. The spec chose it (AC-4); record it as an accepted exception or move to a run-bus job in a later spec.

## Manual checks

Prerequisites: `./scripts/dev.sh`, then add an OpenAI key in Settings, or set the `risk_brief` model to a provider with a key.

1. **Generate, cache and wrapping (AC-1, AC-4, AC-31, AC-55, AC-56).**
   1. Open PR #482 → Overview. You should see the "PR Brief" section above Description, with **Generate brief**.
   2. Click it. The buttons show loading, then the banner, Risk areas, Blast radius (right) and Review focus render.
   3. The API log shows exactly one `pr brief generated` line with `tokensIn`, `inputTokens.total` ≤ 8000 and `missingSources` (includes `smart_diff`, `intent`).
   4. Reload the page. The same brief appears and no new log line is written.
2. **Review focus → Files changed (AC-71, AC-72, AC-73, AC-77).**
   1. Tab onto a Review focus item: the focus ring is visible, and hovering the path shows the full path.
   2. Click an item that has a line. The URL becomes `?tab=diff&file=<path>&line=<n>`, the file card is expanded (even if it is large), the page scrolls to that row, and the row is highlighted.
   3. Click an item without a line. The card scrolls to its top.
   4. Switch tabs. `file`/`line` are dropped from the URL.
3. **Blast-only item (AC-74).** If an item's file is only a Blast caller, clicking it opens GitHub in a new tab at `blob/<ref>/<file>#L<n>`.
4. **Not in diff (AC-75).** Open `?tab=diff&file=does/not/exist.ts`. The note "File not in this PR's diff" appears.
5. **Stale (AC-13, AC-65).** In psql, `UPDATE pull_requests SET head_sha='deadbeef' WHERE number=482;` (dev DB only, or let a real new commit sync), then reload Overview. The badge "Generated for <sha7>, PR has new commits" and **Regenerate** appear.
6. **Rate limit (AC-11).** `for i in $(seq 1 6); do curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:3001/pulls/<prId>/brief; done`. The 6th response within a minute is `429`. A `409 brief_in_progress` may appear if calls overlap; run them sequentially. Note that this spends up to 5 model calls.
7. **Error inline (AC-53).** Remove the key in Settings and click refresh. An inline error appears with the Settings message and **Retry**, no toast, and the previous brief stays visible.
