# Severity Counters: implementation plan

Spec: [`spec.md`](./spec.md). Client-only; do the phases in order, each ends green.
Before editing, read `client/CLAUDE.md`, `client/LEARNINGS.md`, `client/README.md`
and `client/src/vendor/ui/README.md`.

All paths below are relative to
`client/src/app/repos/[repoId]/pulls/[number]/_components/FindingsPanel/` unless
they start with `client/`.

## What is deliberately not in this plan

- No server change: no route, table, migration or contract (`Severity` already exists).
- No new hook or query, no LLM call.
- No edits to `FindingCard`, `ReviewRunAccordion`, `FindingsTab` or the header
  "blockers" count.
- No custom palette: `SEV` / `SeverityBadge` from `@devdigest/ui`.

## Phase 1: Pure logic

1. **`constants.ts`**: add
   ```ts
   import type { Severity } from "@devdigest/shared";
   /** Levels shown in the counter row, in display order (contract enum, no INFO). */
   export const SEVERITY_LEVELS = ["CRITICAL", "WARNING", "SUGGESTION"] as const satisfies readonly Severity[];
   ```
2. **`helpers.ts`**:
   - `countBySeverity(findings: FindingRecord[]): Record<Severity, number>`:
     start from `{ CRITICAL: 0, WARNING: 0, SUGGESTION: 0 }`, increment per finding.
   - Extend `visibleFindings(findings, hideLow, severity: Severity | null = null)`:
     confidence filter → severity filter → existing sort. The default keeps current
     callers unchanged.
3. **`helpers.test.ts`** (new): `countBySeverity` on a mixed list and on `[]`
   (all zeros); `visibleFindings` with severity only, with hideLow only, and with both.

**Checkpoint:** `cd client && pnpm exec vitest run FindingsPanel`.

## Phase 2: UI

4. **i18n** `client/messages/en/prReview.json` → inside `panel`:
   ```json
   "severity": {
     "CRITICAL": "CRITICAL",
     "WARNING": "WARNING",
     "SUGGESTION": "SUGGESTION",
     "filterBy": "Filter by {level}",
     "clearFilter": "Clear {level} filter"
   }
   ```
5. **`SeverityCounters/`** (`SeverityCounters.tsx`, `styles.ts`, `index.ts`), shape
   as `src/app/agents/_components/AgentCard/`:
   - Props `{ counts, active, onToggle }` (spec R2).
   - Map `SEVERITY_LEVELS` to `<button type="button" aria-pressed …>` with
     `Icon[SEV[sev].icon]`, the count (`className="tnum"`) and
     `t(\`panel.severity.${sev}\`)`; `·` separators between buttons.
   - Styles: `counter` base (transparent bg, 1px transparent border, radius 5,
     `color: SEV[sev].c`, 12px/600, uppercase), `counterActive(sev)` (bg
     `SEV[sev].bg`, border `SEV[sev].c`), `counterDimmed` (`opacity: 0.5`).
     Build per-level styles from `SEV`, no hardcoded colors.
6. **`FindingsPanel.tsx`**:
   - `const [severity, setSeverity] = React.useState<Severity | null>(null);`
   - `const counts = React.useMemo(() => countBySeverity(findings), [findings]);`
   - `shown = useMemo(() => visibleFindings(findings, hideLow, severity), [findings, hideLow, severity])`.
   - `const toggleSeverity = (sev: Severity) => setSeverity((cur) => (cur === sev ? null : sev));`
   - `React.useEffect(() => setFocusIdx(0), [severity, hideLow]);`
   - Render `<SeverityCounters counts={counts} active={severity} onToggle={toggleSeverity} />`
     as the first child of `s.toolbar` (the toggle group keeps `marginLeft: auto`).
   - Update the header comment of the file to mention the severity filter.

**Checkpoint:** `cd client && pnpm typecheck`.

## Phase 3: Tests

7. **`SeverityCounters/SeverityCounters.test.tsx`**: renders three buttons with the
   given counts including `0`; `aria-pressed` reflects `active`; click calls
   `onToggle` with the level.
8. **`FindingsPanel.test.tsx`** (same `vi.mock` of `useFindingAction` and
   `NextIntlClientProvider` wrapper). Fixture: 2 CRITICAL, 1 WARNING with
   confidence 0.4, 1 SUGGESTION.
   - Counters show 2 / 1 / 1.
   - Click CRITICAL → only the two critical titles remain; CRITICAL `aria-pressed="true"`.
   - Click WARNING → highlight moves; only the WARNING title remains.
   - Click WARNING again → all four titles, no button pressed.
   - WARNING + Hide low confidence → "No findings match".
   - A fixture without SUGGESTION renders `0` for it.

**Checkpoint:** `cd client && pnpm typecheck && pnpm test`.

## Phase 4: Validation

9. Manual: `./scripts/dev.sh`, open a PR with reviews → Agent runs → expand a run.
   - Compare each counter with the cards in the list.
   - Click CRITICAL, then WARNING, then WARNING again.
   - With DevTools → Network open, confirm clicks send no requests.
   - Turn on Hide low confidence with a filter active.
   - Accept / dismiss a finding and check the counters stay consistent.
10. Review the diff yourself or in a separate chat / model.

## Phase 5: Completion

11. Commit on `l01-severity-counters`, open a PR into the fork's `main` with: the
    five phases (plan, what was cut, how it was checked), a 1–3 min video following
    the spec's acceptance criteria, and the reviewer-run report.
12. Run the `engineering-insights` skill (writes `client/LEARNINGS.md`; the
    assignment calls it `INSIGHTS.md`). State in the PR whether it ran on its own.

## Files touched

| File | Change |
|---|---|
| `FindingsPanel/constants.ts` | `SEVERITY_LEVELS` |
| `FindingsPanel/helpers.ts`, `helpers.test.ts` (new) | `countBySeverity`, severity param on `visibleFindings` |
| `FindingsPanel/FindingsPanel.tsx`, `FindingsPanel.test.tsx` | filter state, counters, focus reset |
| `FindingsPanel/SeverityCounters/*` (new) | counter row component + test |
| `client/messages/en/prReview.json` | `panel.severity.*` |

## Risks

- **Stale focus index:** without the reset in step 6, `a`/`d` could act on an
  undefined or wrong card after the list shrinks.
- **Global key handler:** buttons are not `INPUT`/`TEXTAREA`, so `j/k/a/d` still
  fire after clicking a counter; this is the intended existing behavior.
- **Multiple open runs:** each run's `FindingsPanel` registers its own `keydown`
  listener (pre-existing); the filter does not change that.
