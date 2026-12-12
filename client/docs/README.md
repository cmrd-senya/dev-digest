# client: code map

Where things are in `@devdigest/web` and how data reaches the screen. Setup and the
route list are in [`../README.md`](../README.md), conventions in
[`../CLAUDE.md`](../CLAUDE.md), past pitfalls in [`../LEARNINGS.md`](../LEARNINGS.md),
feature specs in [`../specs/`](../specs/README.md).

## Map

| Concern | Path |
|---|---|
| Pages (App Router, thin) | `src/app/**/page.tsx` |
| Feature components | `src/app/**/_components/<Name>/` (`<Name>.tsx`, test, `helpers.ts`, `styles.ts`; older folders also have a legacy `index.ts`) |
| PR list (`/repos/:repoId/pulls`) | `src/app/repos/[repoId]/pulls/` → `PRRow`, `FindingsCell`, `RunCostBadge`, `constants.ts` (`COLUMN_KEYS`, `GRID`) |
| PR detail | `src/app/repos/[repoId]/pulls/[number]/` → `_components/` (tabs, review runs, findings, trace drawer) |
| Skills (`/skills`, `/skills/:id`) | `src/app/skills/` → `SkillsWorkspace`, `SkillCard`, `SkillEditor` (Config / Preview / Versions, `BodyEditor`; line diff in `VersionsTab/helpers.ts`), `ImportSkillModal`; agent side: `agents/[id]/_components/AgentEditor/_components/SkillsTab`; hooks `src/lib/hooks/skills.ts`; constants `src/lib/skills.ts` |
| Conventions (`/repos/:repoId/conventions`) | `src/app/repos/[repoId]/conventions/` → `ConventionsWorkspace`, `ConventionCard` (evidence link helpers), `CreateSkillModal` (`buildSkillBody`); hooks `src/lib/hooks/conventions.ts`; constants `src/lib/conventions.ts` |
| HTTP client | `src/lib/api.ts` (`api`, `apiFetch`); components never call `fetch` |
| Query / mutation hooks | `src/lib/hooks/` (`core.ts`: repos, pulls, settings; `reviews.ts`: runs, reviews, finding actions, SSE) |
| API types | `@devdigest/shared` → `src/vendor/shared/` (hand-maintained copy of the server's) |
| UI kit | `@devdigest/ui` → `src/vendor/ui/` (`SEV`, `SeverityBadge`, `Badge`, `Toggle`, `EmptyState`, …) |
| Strings | `messages/en/<namespace>.json`, read with `useTranslations` |

## Data flows

**PR list.** `usePulls(repoId)` → `GET /repos/:id/pulls` → `PrMeta[]`. Each row
already carries `score`, `cost_usd` and `findings` (severity counts summed over
the latest run of each agent, plus a capped hover preview), so the list makes one
request and hovering makes none.

**PR detail → Agent runs.** `page.tsx` calls `usePrReviews(prId)` (key
`["reviews", prId]`) → `FindingsTab` → one `ReviewRunAccordion` per review →
`FindingsPanel` (severity counters + filters via `visibleFindings`) →
`FindingCard`. Accept / dismiss (`useFindingAction`) invalidates
`["reviews", prId]`, and every count recomputes from the refetched props.

**PR detail → Overview → Blast radius.** `OverviewTab` → `BlastRadius`
(`OverviewTab/_components/BlastRadius/`) → `usePrBlast(prId)` (key `["blast", prId]`,
`GET /pulls/:id/blast`). Callers link to GitHub at `source_ref` (the indexed commit).
When `degraded`, `ResyncButton` posts `/repos/:id/resync`, polls index-state until
`updatedAt` moves, then invalidates `["blast", prId]`. Strings: `messages/en/blast.json`.

**Live runs.** Progress arrives over SSE (`useRunEvents`), never polling; on
completion the runs / reviews queries are invalidated.

## Before you change

- A contract the UI uses changed on the server? Port it into `src/vendor/shared/`
  by hand; the two copies are not synced automatically.
- A floating element inside the PR list must use a portal: the table card has
  `overflow: hidden` (see `FindingsCell`).
- Rows and accordion headers are click targets: stop propagation in nested
  interactive elements (portal events bubble through React too).
