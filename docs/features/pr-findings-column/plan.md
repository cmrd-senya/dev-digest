# PR Findings Column: implementation plan

Spec: [`spec.md`](./spec.md). Status: implemented (all phases done, 2026-11-30).
Do the phases in order; each one ends green on its own. Before editing a package,
read its `CLAUDE.md`, `docs/README.md` and `LEARNINGS.md`. The design reference is
`screen_dashboard.jsx` (`FindingsCell`, `FindingsTooltip`) in the course design file.

## What is deliberately not in this plan

- No schema change or migration: everything is computed on read from `reviews` +
  `findings` + `agents`.
- No new route and no request on hover: the summary ships with `GET /repos/:id/pulls`.
- No model call.
- No change to the PR detail page or its per-run counters (`client/specs/severity-counters/`).

## Phase 1: Contract (both copies of `@devdigest/shared`)

1. In `server/src/vendor/shared/contracts/platform.ts`, import `Severity` from
   `./findings.js` and add, **above** `PrMeta` (so no `z.lazy` is needed):
   - `PrFindingPreview`: `id`, `severity: Severity`, `title`, `category`, `file`,
     `start_line`, `end_line`, `confidence`, `rationale`, `agent_name` (nullish).
   - `PrFindingsSummary`: `CRITICAL`, `WARNING`, `SUGGESTION`, `runs` (ints) and
     `preview: PrFindingPreview[]`.
   - `PrMeta.findings: PrFindingsSummary.nullish()` (`null` = never reviewed;
     nullish so older payloads still parse).
2. Make the identical edit in `client/src/vendor/shared/contracts/platform.ts`
   (the two copies happened to match here; check with `diff` afterwards).
3. `server/test/contracts.test.ts`: `PrMeta` parses with a summary, with `null`,
   and without the field; a preview item with severity `INFO` is rejected.

## Phase 2: Server aggregation

4. **Pure logic**, new `server/src/modules/pulls/findings.ts`:
   - `latestReviewIdsByPr(reviewsNewestFirst)`: first review seen per
     `(prId, agentId ?? '')` wins, so agentless reviews count as one agent.
   - `summarizeFindings(reviewIds, findingRows)`: count per severity over those
     reviews (ignore severities outside the enum), `runs = reviewIds.length`,
     preview sorted by severity then confidence desc, capped at
     `PREVIEW_LIMIT_PER_SEVERITY = 10` **per level**, `rationale` cut to
     `RATIONALE_MAX = 240` chars with `…`.
5. **Route**, `server/src/modules/pulls/routes.ts`, `GET /repos/:id/pulls`:
   - Extend the existing newest-first reviews query (used for `score`) to select
     `id` and `agentId`, scope it by `workspaceId`, and order by
     `createdAt desc, id desc` (stable tie-break).
   - Feed it to `latestReviewIdsByPr`; if any ids, run **one** findings query:
     `findings ⋈ reviews ⟕ agents ON agents.id = reviews.agent_id WHERE
     findings.review_id IN (latest ids)`, selecting the preview fields + `agents.name`.
   - Group the rows by `reviewId` first (avoids an O(PRs × findings) scan), then
     `summarizeFindings` per PR; return `findings: findingsByPr.get(id) ?? null`.
   - Follows the handler's existing pattern (score and cost are also queried
     here). Extract `pulls/repository.ts` before adding another aggregate.

**Checkpoint:** `cd server && pnpm typecheck`.

## Phase 3: Server tests

6. `server/test/pulls-findings.test.ts` (unit, no Docker): latest review per
   (PR, agent) incl. agentless; sums over the given reviews only; unknown
   severity ignored; a run with no findings → zeros and `runs: 1`; preview order;
   per-level cap keeps every level present while counts stay uncapped; rationale
   truncation.
7. `server/test/reviews.it.test.ts` → `describe('PR list findings column')`
   (Testcontainers Postgres): two agents, where Security has an older run (3
   CRITICAL) superseded by a newer one (1 CRITICAL + 1 WARNING), General has 1
   SUGGESTION, an agentless review has 1 WARNING, plus a `summary` review that
   must be ignored → `{ CRITICAL: 1, WARNING: 2, SUGGESTION: 1, runs: 3 }`, preview
   severities in order, `agent_name` filled; a never-reviewed PR → `null`.

**Checkpoint:** `cd server && pnpm exec vitest run --exclude '**/*.it.test.ts'` and
`pnpm exec vitest run reviews.it` (needs Docker; it self-skips without it, which
does not count as green).

## Phase 4: Client column

8. **Strings**, `client/messages/en/prReview.json`, under **`list`** (not
   `smartDiff`, which has the same `filesCount` leaf, so anchor edits on the parent):
   `columns.findings`, and `findings.{none, previewTitle, level.{CRITICAL,WARNING,SUGGESTION}, levelLabel, more, byAgent, cellLabel}`.
   `previewTitle` is ICU: `{count, plural, one {# {level} finding} other {# {level} findings}} {runs, plural, one {in this run} other {in the latest # runs}}`.
9. **Component** `client/src/app/repos/[repoId]/pulls/_components/FindingsCell/`:
   - `constants.ts`: `SEVERITY_LEVELS`, `CLOSE_DELAY_MS = 120`, preview width /
     max height / gap / viewport margin.
   - `helpers.ts`: `severityEntries` (non-zero levels in order), `previewFor`
     (one level's items), `lineRange`, `placePreview` (below the anchor, or above
     when it doesn't fit and there is more room above; clamped horizontally).
   - `styles.ts`: `CSSProperties` from `SEV` and CSS variables only. Use
     longhands (`borderBottom*`, `backgroundColor`) for anything toggled per
     render, or React warns about shorthand collisions.
   - `FindingsCell.tsx`: `role="group"` cell; one focusable span per level
     (icon + count, dotted underline). `mouseenter` / `focus` on a span →
     `show(sev, span)`: cancel the pending close, place under that span, set
     `{ severity, position }`. `mouseleave` / `blur` → close after
     `CLOSE_DELAY_MS`. The hovered span gets `SEV[sev].bg`. While open: close on
     Escape, resize, and scroll outside the preview. `onClick` stops propagation
     (the row navigates). `null` / all-zero summary → muted `—`.
   - `FindingsPreview.tsx`: rendered via `createPortal(…, document.body)` with
     `position: fixed` (the list card has `overflow: hidden`). Header = text-only
     `previewTitle` with that level's count (no icon); items =
     `previewFor(summary, severity)` with compact `SeverityBadge`, title,
     `CategoryTag`, `file:line`, `ConfidenceNum`, agent, 2-line rationale with
     markdown markers stripped; `+N more` when the API capped that level. Its
     `onMouseEnter` cancels the close; `onClick` stops propagation, because
     React bubbles portal events to the row.
10. **Wiring:** `pulls/constants.ts`: add `findings` to `COLUMN_KEYS` after
    `score` and a `116px` track to `GRID` (header and rows share it).
    `PRRow.tsx`: `<FindingsCell summary={pr.findings} />` between score and cost.

**Checkpoint:** `cd client && pnpm typecheck`.

## Phase 5: Client tests

11. `FindingsCell/FindingsCell.test.tsx`:
    - one icon per non-zero level; `—` for `null`, `undefined` and all zeros;
    - hovering WARNING lists only warnings, with the header
      `2 warning findings in the latest 2 runs`, `file:start-end`, agent, and the
      stripped rationale; hovering CRITICAL lists only criticals;
    - moving CRITICAL → WARNING leaves one preview, moves the highlight and
      `aria-describedby`, and logs no React style warning (`console.error` spy);
    - keyboard focus opens it; a single run reads `in this run`;
    - `+28 more` when the level's count exceeds its preview items;
    - stays open when the pointer moves into the preview, closes after leaving
      both (fake timers); Escape closes; clicks never reach the row's `onClick`;
    - helpers: `severityEntries`, `previewFor`, `lineRange`, `placePreview`.

**Checkpoint:** `cd client && pnpm typecheck && pnpm test`.

## Phase 6: Validation and wrap-up

12. `cd reviewer-core && npm run typecheck && npm test`: it compiles against the
    server's `@devdigest/shared`, so the contract change must not break it.
13. Manual: `./scripts/dev.sh` → `/repos/<acme payments-api>/pulls`. On PR #482
    (seeded: 1 CRITICAL, 1 WARNING) hover each icon and check the preview lists
    that level only; move between icons; scroll the page while open; click an
    icon (no navigation); DevTools → Network shows no request on hover. Check the
    header and rows stay aligned at ~1280px.
14. Run the `engineering-insights` skill (entries with `path:line`).

## Files touched

| Package | Files |
|---|---|
| server | `src/vendor/shared/contracts/platform.ts`, `src/modules/pulls/findings.ts` (new), `src/modules/pulls/routes.ts`, `test/pulls-findings.test.ts` (new), `test/reviews.it.test.ts`, `test/contracts.test.ts` |
| client | `src/vendor/shared/contracts/platform.ts`, `pulls/_components/FindingsCell/*` (new), `pulls/_components/PRRow/PRRow.tsx`, `pulls/constants.ts`, `messages/en/prReview.json` |
| reviewer-core | none (type-check only) |

## Risks

- **Clipping:** any non-portal popover inside the list is cut off by the card's
  `overflow: hidden`.
- **Click-through:** portal events bubble to `PRRow`; without `stopPropagation`
  on the preview, a click inside it opens the PR.
- **Payload size:** up to 30 preview items per PR ship with the list; fine for
  tens of PRs, revisit (lazy per-PR fetch) if lists grow to hundreds.
- **Counting rule:** dismissed findings are counted (spec D2); changing that is a
  `WHERE dismissed_at IS NULL` in the findings query plus the integration test.
