# Client: structure, React, Next (react-code-organization, react-best-practices, next-best-practices)

> 2026-12-02, read-only. Verified by hand: #2 (`ConfigTab.tsx:28-39` re-syncs only on `agent.id`), #3 (`[number]/page.tsx:175-181` does not pass `running` to `RunTraceDrawer`).

## Bugs and risks
1. **[high] `a`/`d` act on findings in every open run at once.** Each `FindingsPanel` attaches its own `window` keydown handler (`FindingsPanel.tsx:49-61`), and `FindingsTab.tsx:157` renders one panel per run. Fix: one active panel (state in FindingsTab) or `onKeyDown` on the panel container. M.
2. **[high] ConfigTab undoes an `enabled` toggle made from the list.** Nine server fields are copied into `useState` (`ConfigTab.tsx:18-26`) and re-synced only on `agent.id` (`:29-39`); toggling via `agents/[id]/page.tsx:89` is then overwritten on Save (`:68`). Fix: `<ConfigTab key={agent.id}>` without the effect; send only changed fields / remove `enabled` from the form. S.
3. **[high] The trace drawer never shows a live run as live.** `RunTraceDrawer.tsx:41` has `running = false` and `page.tsx:175-181` does not pass it, even though "Open run trace" opens on a running run (`FindingsTab.tsx:48-50,91`). Fix: `running={liveRunIds.includes(traceRunId)}`. S.
4. **[medium] Double toast on an inline-comment error:** `DiffTab.tsx:36-38` plus the global one in `providers.tsx:41-43` (contradicts client/CLAUDE.md). S.
5. **[medium] `RunStatus.onDone` fires repeatedly.** `wasRunning.current` is never reset, the effect depends on an inline `onDone` (`RunStatus.tsx:21-26`, `page.tsx:156-160`), giving 3 invalidations on every re-render. Fix: reset the ref / a callback ref / move to a data hook (#7). S.
6. **[low] Unhandled rejections from `mutateAsync`** (`RunReviewDropdown.tsx:41-49` try/finally, `CreateAgentModal.tsx:24-34`). Fix: `mutate(vars, { onSuccess, onSettled })`. S.

## Data layer
7. **[medium] Inline query keys and invalidation in the page.** `page.tsx:51-58` duplicates `["pr-active-runs", prId]`/`["pr-runs", prId]` from `reviews.ts:30,42,67-68`; `useRunReview` invalidates only `["reviews"]`; `useCancelRun` (`:74-78`) invalidates nothing; no key factory anywhere. Fix: `reviewKeys`/`runKeys`, invalidation inside the hooks, `useRunSettled(prId)`. M.
8. **[medium] FindingsTab receives a mutation and 13 props.** `cancelMutation: UseMutationResult<any,...>` (`FindingsTab.tsx:20`, from `page.tsx:50,150`); `reviewRunning` is derived; pass-through `useCallback`s (`FindingsTab.tsx:52-64`, `PrDetailHeader.tsx:31-37`). Fix: call the hooks inside FindingsTab. S.

## Structure / Next
9. **[medium] The PR detail page is thick:** 185 lines, a client page holding resolution, invalidation, URL params, derivations, `window.confirm` and three shells (`[number]/page.tsx`). Fix: `_components/PrDetailView/` + a `useTabParam` hook; `page.tsx` becomes a server component. M.
10. **[medium] PR-list filter/sort is inline** (`pulls/page.tsx:49-61`); the header comment (`:2`) says sort lives in the URL, but it is `useState` (`:46-47`). Fix: tested `filterPulls`/`sortPulls` in `pulls/helpers.ts`, sort in the URL. S.
11. **[medium] Each page mounts its own `AppShell`** (`app/page.tsx:22`, `pulls/page.tsx:66,73`, `[number]/page.tsx:92,100,112,124`, `agents/[id]/page.tsx:42,54`, `AgentsListView.tsx:28`, `SettingsView.tsx`), so the shell, command palette and shortcuts remount on every navigation. Fix: `app/(shell)/layout.tsx` + a breadcrumb context. L.
12. **[medium] No `error.tsx`/`global-error.tsx`/`loading.tsx`/`not-found.tsx`** and no ErrorBoundary; `layout.tsx:30` uses `<Suspense fallback={null}>`. A render error blanks the whole app. S.
13. **[low] Unnecessary client pages:** `onboarding/page.tsx:3` and others (fixed together with #9). S.

## Duplicates that have already drifted
14. **[medium] Three severity color maps:** `FindingCard/constants.ts:4-9` (`--sugg`) vs `FindingsSection.tsx:12-16` (`--accent`) vs the canonical `SEV` (`vendor/ui/primitives/tokens.ts:6`); FindingsSection also hand-rolls a SeverityBadge and `lineLabel`. S.
15. **[medium] Verdict and status colors are duplicated:** `ReviewRunAccordion.tsx:16-20` (`comment`→`--warn`) vs `VerdictBanner/constants.ts:16` (`--info`); raw `verdict.replace("_"," ")` (`:94`) bypasses i18n; `PrDetailHeader.tsx:39-44` repeats `STATUS_META`. S.
16. **[low] `formatWhen` is duplicated** (`ReviewRunAccordion.tsx:22-25`, `CommentCard.tsx:11-14`); `RunHistory.tsx:143,200` shows only the time, no date. Fix: `src/lib/format-date.ts`. S.
17. **[low] "Keep the current model in the options" is duplicated** (`ConfigTab.tsx:45-46` with `unshift` mutation, `SettingsModels.tsx:44-46`); `PROVIDER_OPTIONS` exists twice; `STRATEGY_VALUES`/`CI_FAIL_ON_VALUES` re-type zod enums (`knowledge.ts:155,162,167`). Fix: `withCurrentOption()` in `lib/model-label.ts`, `Provider.options`. S.
18. **[low] `RunHistory.tsx` has 247 lines** with styles inside the file, untested `outcomeOf`, cost formatting duplicated from RunCostBadge (`:205-218`), and a hardcoded `"Agent"` (`:178`). M.

## i18n, colors, imports
19. **[medium] Hardcoded strings in 11 components** (FindingsTab, PrDetailHeader, `[number]/page.tsx`, ReviewRunAccordion with English plurals, DiffTab, OverviewTab, AddRepoView, `app/page.tsx`, `agents/[id]/page.tsx`, RunReviewDropdown) and colors (`AddRepoView.tsx:115` rgba, `comments.ts:121` `#fff`). M.
20. **[low] Import hygiene:** 47 legacy `index.ts`, 5 `export *` in `lib/hooks/index.ts`, ~60 imports through barrels, 46 deep relative imports into `lib/`/`components/` (e.g. `../../../../../../../lib/hooks/reviews`), mixed default/named exports (RunTraceDrawer default-only). Fix: a dedicated refactor. M.

**Minor:** `PRRow.tsx:22-26` is a clickable div with no keyboard support; `RunHistory.tsx:232-240` is a `span role=button` with no key handler; `PrRowView` (`lib/types.ts:38`) is unused; `Showcase` points to a non-existent route; the `repo-context.tsx:51` value is not memoized.

**Done well:** HTTP only through `lib/api.ts`; one-way imports are already respected (nothing in lib/components imports app, no imports from sibling routes, `RunCostBadge` was promoted correctly); domain rules in tested helpers (`visibleFindings`, `countBySeverity`, `SEVERITY_LEVELS`); centralized error UX; new folders follow the target structure.
