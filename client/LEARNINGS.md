# Learnings: client

Notes left by earlier sessions for the next one. Append-only: add entries at the end
of a section, never rewrite existing ones. Entries are drafts until a human has
reviewed them. Written by the `engineering-insights` skill.

## What Works

- 2026-11-29: To make a module-level `vi.mock` return different data per test, keep the data in `vi.hoisted(() => ({ trace: ... }))` and reset it in `afterEach`. A plain `let` is not reliably usable inside the hoisted factory. (`RunTraceDrawer/RunTraceDrawer.test.tsx`, `current`)

## What Doesn't Work
- 2026-11-29: Do not query a toggle button by an end-anchored accessible name like `/CRITICAL$/` when its `aria-label` changes with state ("Filter by CRITICAL" vs "Clear CRITICAL filter"): the query stops matching once the button is active. Scope with `within(getByRole("group", { name }))` and match `\bLEVEL\b`. (`FindingsPanel/FindingsPanel.test.tsx`, `counter`)

## Codebase Patterns

- 2026-11-29: Format USD and token counts only with `formatUsd` / `formatTokenPair` from `pulls/_components/RunCostBadge`. The trace drawer's old `formatTokens` was removed so every screen shows the same `8.2K→1.3K` and `$0.0013`, and `formatUsd(null)` returns `—`, never `$0.00`. (`pulls/_components/RunCostBadge/helpers.ts`)
- 2026-11-29: Adding a PR-list column takes three coordinated edits: a key in `COLUMN_KEYS`, a track in `GRID` (shared by the header and `PRRow`), and the cell in `PRRow`. If they drift, the header and rows go out of alignment. (`pulls/constants.ts`, `GRID`)
- 2026-11-29: Put an interactive element inside the `ReviewRunAccordion` header in a `span` with `onClick={e => e.stopPropagation()}`, because the whole header is a toggle button. (`ReviewRunAccordion.tsx`, cost badge)
- 2026-11-29: Any filter that shrinks `shown` in `FindingsPanel` must reset `focusIdx` to 0, because the global `keydown` handler uses `shown[focusIdx]` for `a`/`d` accept/dismiss and would act on a different card or nothing. (`FindingsPanel.tsx`, `useEffect(() => setFocusIdx(0), [severity, hideLow])`)
- 2026-11-29: Iterate severity levels with `SEVERITY_LEVELS` (contract enum `CRITICAL|WARNING|SUGGESTION`), not `Object.keys(SEV)`, because the UI token map `SEV` also has `INFO`, which no finding can have. (`FindingsPanel/constants.ts`, `SEVERITY_LEVELS`)

## Tool & Library Notes

## Recurring Errors & Fixes

- 2026-11-29: "Removing a style property during rerender (borderColor) when a conflicting property is set (border)": a base style used the `border` shorthand while the active-state style added `borderColor`. Use longhands only (`borderWidth`/`borderStyle`/`borderColor`, `backgroundColor`) in any style that is merged with state overrides; a rerender test with `vi.spyOn(console, "error")` catches it. (`FindingsPanel/SeverityCounters/styles.ts`, `counter`)

## Session Notes

- 2026-11-29: Run Cost Badge: added `RunCostBadge` (compact/full) to the PR list Cost column, the Review runs header and the trace drawer's COST stat; ported `cost_usd` contract fields into `src/vendor/shared`.
- 2026-11-29: Severity Counters: added `SeverityCounters` (count + toggle filter per severity) to `FindingsPanel`, client-only; `visibleFindings` takes an optional severity. Spec and plan in `docs/features/severity-counters/`.

## Open Questions
