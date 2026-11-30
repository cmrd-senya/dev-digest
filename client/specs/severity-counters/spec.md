# Severity Counters: specification

Status: draft · Owner: TBD · Date: 2026-11-29

## 1. Goal

On the PR page → **Agent runs** tab → **Review runs**, an expanded run shows a row
of per-severity counters above its finding cards:

`3 CRITICAL · 5 WARNING · 2 SUGGESTION`

Clicking a level filters that run's list to findings of that level; clicking the
active level again clears the filter. Today the only way to see the distribution
is to scroll the list and count by eye.

The feature is **client-only**: no new route, table, migration, contract, query or
model call. It works on the findings `FindingsPanel` already receives.

| # | Screen | Where | Example |
|---|---|---|---|
| S1 | PR detail → Agent runs → Review runs → expanded run | `FindingsPanel` toolbar, left side, above the card list (Hide low confidence stays on the right) | `1 CRITICAL · 3 WARNING · 1 SUGGESTION` |

Out of scope:
- The `N blockers` text in the `ReviewRunAccordion` header (unrejected CRITICALs).
  It is a different number and stays as it is.
- Severity icons in the Timeline and the Findings column/popover on the PR list.
- `FindingCard`: no changes.
- Persisting the filter (URL, local storage) or sharing it across runs.

## 2. Where the data comes from

`GET /pulls/:id/reviews` (`server/src/modules/reviews/routes.ts`) →
`usePrReviews(prId)` (query key `["reviews", prId]`, `client/src/lib/hooks/reviews.ts`) →
`pulls/[number]/page.tsx` → `FindingsTab` (`runs`) → `ReviewRunAccordion`
(`review.findings`) → `FindingsPanel` (`findings`) → `visibleFindings()` → `FindingCard`.

- `FindingRecord.severity` is the Zod enum `Severity` in
  `vendor/shared/contracts/findings.ts`: `CRITICAL | WARNING | SUGGESTION`.
  No other levels are introduced. (`SEV` in `@devdigest/ui` also has `INFO`; it is
  not part of the contract and is not shown.)
- Accept / dismiss (`useFindingAction`) invalidates `["reviews", prId]`; the refetch
  passes `FindingsPanel` a new `findings` prop, so counters recompute without any
  extra wiring.

## 3. Definitions

- **Run findings**: `review.findings` for one run, i.e. the `findings` prop of
  `FindingsPanel`, including accepted and dismissed findings (the list shows them too).
- **Severity count** `counts[sev]`: the number of run findings with `severity === sev`.
  Always defined for all three levels (0 if none).
- **Severity filter** `severity: Severity | null`: local state of one
  `FindingsPanel`. `null` means no filter.
- **Shown findings**: run findings that pass hide-low-confidence (if on) **and**
  the severity filter (if set), sorted by severity as today.

## 4. Requirements

### R1 Counting

- R1.1 Counts are computed on the client from the run findings with
  `useMemo`. No request is sent.
- R1.2 Counts are taken over **all** run findings, independent of the Hide low
  confidence toggle (decision D1). Without hideLow, the count of a level equals the
  number of cards of that level in the list.
- R1.3 Counts update after accept / dismiss without a page reload (via the existing
  query invalidation).

### R2 Counter row (`SeverityCounters` component)

Location: `pulls/[number]/_components/FindingsPanel/SeverityCounters/`
(`SeverityCounters.tsx`, `styles.ts`, `index.ts`, `SeverityCounters.test.tsx`).

```ts
type SeverityCountersProps = {
  counts: Record<Severity, number>;
  active: Severity | null;
  onToggle: (sev: Severity) => void;
};
```

- R2.1 Renders three `<button type="button">` in the fixed order CRITICAL, WARNING,
  SUGGESTION, separated by `·`. Each shows the `SEV[sev]` icon, the count and the
  level label, colored with `SEV[sev].c` (icon + label + color, never color alone).
- R2.2 A level with 0 findings is still shown as `0` and is clickable (decision D2).
- R2.3 `aria-pressed={active === sev}`; `aria-label` / `title` from i18n
  ("Filter by CRITICAL" / "Clear CRITICAL filter").
- R2.4 Active state (P3):
  - the active counter gets `SEV[sev].bg` background and a `SEV[sev].c` border;
  - while a filter is on, the other two counters are dimmed (`opacity ≈ 0.5`);
  - the highlight does not depend on hover, so the state is clear from a screenshot;
  - with no filter, all three counters look the same.
- R2.5 Colors only from `SEV` / CSS variables; styles in `styles.ts` as
  `CSSProperties`. No new palette.
- R2.6 Labels come from `client/messages/en/prReview.json`, key `panel.severity.*`,
  not from `SEV.label` or literals in code.

### R3 Filtering (`FindingsPanel`)

- R3.1 Click on an inactive level → `severity = sev` (only one level can be active;
  clicking another level moves the filter and the highlight to it).
- R3.2 Click on the active level → `severity = null` (full list, no highlight).
- R3.3 The severity filter and Hide low confidence combine with AND.
- R3.4 If nothing is left, the existing empty state (`panel.noMatchTitle` /
  `panel.noMatchBody`) is shown.
- R3.5 When the severity filter or hideLow changes, the keyboard focus index
  (`j/k`, `a/d`) resets to 0, so the shortcuts never act on a card that is no
  longer in the list.
- R3.6 The filter is per run: each `ReviewRunAccordion` has its own `FindingsPanel`
  state. Collapsing a run may reset it.

## 5. Acceptance criteria

P1 (blocking):
1. An expanded run shows counters for the three levels in the format
   `N CRITICAL · N WARNING · N SUGGESTION`.
2. With hideLow off, each count equals the number of cards of that level in the run's list.
3. Clicking a level leaves only findings of that level in the list.
4. Clicking the active level again restores the full list.

P2:
5. Clicking a counter sends no network request and starts no agent run (check in
   DevTools → Network).
6. Severity filter + Hide low confidence: the list contains only findings that pass both.
7. Colors and labels come from `SEV` / `SeverityBadge` tokens.
8. Counting and filtering are covered by tests; `pnpm test` and `pnpm typecheck`
   in `client/` are green.

P3:
9. The active counter is highlighted with its `SEV` color, the others dimmed; one
   active level at most; clearing the filter clears the highlight.
10. A level without findings shows `0` and the row does not break.
11. An empty filtered list shows the existing empty state.
12. Labels live in `prReview.json`.
13. After accept / dismiss the counters still match the list without a reload.

## 6. Decisions

- **D1 Counts ignore Hide low confidence.** The numbers describe the run, not the
  current view, so they do not jump when the toggle changes. With both filters on,
  the list may contain fewer cards than the active counter says; this is expected.
  Switching to "count what is visible" is a one-line change
  (`countBySeverity(visibleFindings(findings, hideLow))`).
- **D2 Zero levels are shown as `0`.** The written P3 criterion ("a level without
  findings shows 0") wins over the General Reviewer screenshot in the assignment,
  where a zero level is hidden. A fixed three-slot row is also easier to scan
  across runs.
- **D3 Filter state is local to `FindingsPanel`.** No URL param, no context; the
  filter is a view concern of one run.
