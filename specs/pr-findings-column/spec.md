# PR Findings Column: specification

Status: implemented · Owner: TBD · Date: 2026-11-30 · Plan: [`plan.md`](./plan.md)

## 1. Goal

Show the state of a PR in the **Pull Requests** list without opening it: a
**FINDINGS** column with one severity icon + count per level; hovering an icon
previews the findings of **that level** behind the number. Matches the design (`screen_dashboard.jsx`,
`FindingsCell` + `FindingsTooltip`).

| # | Screen | Where | Example |
|---|---|---|---|
| S1 | PR list (`/repos/:repoId/pulls`) | New **FINDINGS** column between Score and Cost | `⛔ 1  ⚠ 3  💡 2` (SEV icons + counts) |
| S2 | Same, on hover / keyboard focus of **one severity icon** | Floating preview of that level only | hover ⚠ 3 → `3 warning findings in the latest 2 runs`, then the 3 warnings |

No model call. One extra SQL query per list request.

Out of scope: the per-run counters on the PR page (`client/specs/severity-counters/`),
filtering or sorting the list by findings.

## 2. Definitions

- **Latest run per agent**: for one PR, the newest `reviews` row with
  `kind = 'review'` for each `agent_id`. Reviews with `agent_id = null`
  (imported / legacy) count as one more "agent". Summary reviews are ignored.
- **PR findings**: all findings of those latest reviews, including accepted and
  dismissed ones (the same set the per-run list on the PR page shows, so the numbers
  agree with the Review runs tab). See D2.
- **Counts**: `CRITICAL`, `WARNING`, `SUGGESTION` = number of PR findings per level,
  i.e. the **sum over the latest run of each agent**.
- **runs**: how many latest reviews were summed (including runs with 0 findings).

## 3. Requirements

### R1 API (`GET /repos/:id/pulls`)

- R1.1 `PrMeta` gets `findings: PrFindingsSummary | null` (nullish in the contract).
  `null` means the PR has never been reviewed.
  ```ts
  PrFindingsSummary = {
    CRITICAL: number; WARNING: number; SUGGESTION: number;
    runs: number;                       // latest reviews summed
    preview: PrFindingPreview[];        // at most PREVIEW_LIMIT_PER_SEVERITY per level
  }
  PrFindingPreview = {
    id; severity; title; category; file; start_line; end_line;
    confidence; rationale;              // rationale truncated server-side
    agent_name: string | null;
  }
  ```
- R1.2 Preview order: severity (CRITICAL → SUGGESTION), then confidence descending.
  At most `PREVIEW_LIMIT_PER_SEVERITY = 10` items **per level** (a global cap would
  let many criticals crowd warnings and suggestions out, leaving their hover empty);
  `rationale` cut to 240 chars with `…`. Counts are always over **all** PR
  findings, not the preview.
- R1.3 Queries: the existing newest-first reviews query (already used for the score)
  also selects `id` and `agent_id`; the latest review per (PR, agent) is picked in JS.
  Findings of those reviews come from **one** `IN` query joined with `agents` for
  the name. No N+1.
- R1.4 Both copies of `@devdigest/shared` get the new schemas.

### R2 Findings cell (client)

Location: `client/src/app/repos/[repoId]/pulls/_components/FindingsCell/`.

- R2.1 One item per level with a count > 0: `SEV[sev]` icon + count, colored with
  `SEV[sev].c`, dotted underline (design). Levels with 0 are omitted. Each item is
  its own hover / focus target (`tabIndex=0`, `aria-label` "2 warning findings…");
  the cell is a `role="group"`.
- R2.2 `findings == null` or all counts 0 → muted `—` and no preview.
- R2.3 Hover or keyboard focus of an icon opens the preview **for that level** with
  no delay; moving to another icon switches it (one preview at a time). The hovered
  icon gets its `SEV[sev].bg` background. The preview closes ~120 ms after the
  pointer leaves both the icon and the preview, so the preview can be scrolled.
- R2.4 The preview is rendered in a portal with `position: fixed`, because the list
  card clips overflow. It opens below the hovered icon, or above when there is no room.
  It closes on scroll/resize.
- R2.5 Preview content (design `FindingsTooltip`), filtered to the hovered level:
  a text-only header `{n} {level} findings in this run` /
  `… in the latest {runs} runs`, where `n` is the level's count; per finding:
  compact `SeverityBadge`, title, `CategoryTag` (known categories only),
  `file:line` (or `start-end`), `ConfidenceNum`, agent name, rationale clamped to
  2 lines. If the API capped that level: `+{n} more — open the PR to see all`.
- R2.6 Clicks inside the cell or the preview do not open the PR (the row is a link);
  React portal events still bubble to the row, so they are stopped explicitly.
- R2.7 Strings in `client/messages/en/prReview.json` (`list.columns.findings`,
  `list.findings.*`). Colors only from `SEV` / CSS variables.
- R2.8 Column wiring: `COLUMN_KEYS` gets `findings` after `score`, `GRID` gets a track.

## 4. Acceptance criteria

1. A reviewed PR shows severity icons with counts equal to the sum, over each
   agent's latest run, of that run's findings per level.
2. Re-running an agent replaces that agent's contribution (old run not summed).
3. A never-reviewed PR and a PR whose latest runs found nothing show `—`.
4. Hovering an icon shows only that level: `N warning findings in this run` (or
   `in the latest K runs`) where N equals that icon's number, and only warnings
   are listed; hovering another icon switches the preview to its level.
5. Hovering does not navigate; moving into the preview keeps it open.
6. `server` typecheck + unit + integration tests and `client` typecheck + tests pass.

## 5. Decisions

- **D1 Sum of the latest run per agent**, not all runs: re-runs would otherwise
  double-count the same issues.
- **D2 Dismissed/accepted findings are counted.** Keeps the list consistent with the
  per-run counters on the PR page. *Open:* exclude dismissed if the column should
  mean "outstanding issues" (one `WHERE dismissed_at IS NULL`).
- **D3 Preview is shipped with the list**, capped at 10 per level per PR, instead of a
  lazy request on hover: one query for the whole page, the preview is instant, and
  the counts and the preview come from the same snapshot.
- **D4 One preview per severity icon**, not one per cell (user request after the
  first version): the reader usually asks "what are the criticals?", and a mixed
  list hid them among suggestions.
