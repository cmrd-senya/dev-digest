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
| Project Context (`/repos/:repoId/context`) | `src/app/repos/[repoId]/context/` → `ContextWorkspace`, `DocTree` (`buildTree`); shared `src/components/context-doc-preview/DocPreview`, `src/components/context-attach/` (`ContextAttachList`, `CategoryBadge`); tabs `agents/[id]/…/AgentEditor/_components/ContextTab`, `skills/_components/SkillEditor/_components/ContextTab`; hooks `src/lib/hooks/context.ts`; constants `src/lib/context.ts`; reorder helpers `src/lib/reorder.ts` |
| HTTP client | `src/lib/api.ts` (`api`, `apiFetch`); components never call `fetch` |
| Query / mutation hooks | `src/lib/hooks/` (`core.ts`: repos, pulls, settings; `reviews.ts`: runs, reviews, finding actions, SSE; `brief.ts`: PR Brief; `intent.ts`: PR intent) |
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

**Project Context.** `ContextWorkspace` → `useContextDocs(repoId)` (key
`["context", "docs", repoId]`, `GET /repos/:id/context`) → `DocTree`; a selection loads
`useContextFile` (`GET …/context/file?path=`, 404 → inline "not found"). The agent and
skill Context tabs read the sidebar repo (`useActiveRepo`) and `useAgentContext` /
`useSkillContext`; a tick, drop or ↑/↓ PUTs the full ordered list (not optimistic,
controls disabled while pending) and invalidates the doc list (used-by, missing); a
skill save, or a skill link change, also invalidates every agent's attachments.

**PR detail → Overview → Blast radius.** `OverviewTab` → `BlastRadius`
(`OverviewTab/_components/BlastRadius/`) → `usePrBlast(prId)` (key `["blast", prId]`,
`GET /pulls/:id/blast`). Callers link to GitHub at `source_ref` (the indexed commit).
When `degraded`, `ResyncButton` posts `/repos/:id/resync`, polls index-state until
`updatedAt` moves, then invalidates `["blast", prId]`. Strings: `messages/en/blast.json`.

**PR detail → Overview → PR Brief.** `OverviewTab` → `PrBrief`
(`OverviewTab/_components/PrBrief/`, above Description) → `usePrBrief(prId)` (key
`["brief", prId]`, `GET /pulls/:id/brief`) and `useGenerateBrief(prId)` (`POST`; the
hook's `onSuccess` writes the response into the cache, then invalidates; `meta.inlineError`
skips the global toast so the error renders inline with Retry). Layout: `BriefBanner`
(summary or `VerdictBanner` with the latest reviews' headline, refresh, relative time ·
model, cost/tokens, stale badge + Regenerate, missing sources, dropped note), then a
two-column grid that is always rendered: the Intent card left (with the brief's
`RiskAreas embedded` under a divider when a brief exists) and the unchanged
`BlastRadius` right, then `ReviewFocus`. The brief's own intent snapshot is not shown. Links come from `focusTarget`: a PR file → `?tab=diff&file=&line=`, a
Blast-only file → GitHub at the Blast `source_ref`. Strings: `messages/en/brief.json`.

**PR detail → Overview → Intent (SPEC-06).** `IntentCard`
(`OverviewTab/_components/IntentCard/`) → `usePrIntent(prId)` (key `["intent", prId]`,
`GET /pulls/:id/intent`, independent of the brief) and `useDeriveIntent(prId)` (`POST`;
`onSuccess` writes the response into the cache and invalidates `["intent", prId]` and
`["brief", prId]`; `meta.inlineError`). Shows the summary in italics, `✓ IN SCOPE` /
`✕ OUT OF SCOPE` columns (`auto-fit` grid, stacked when narrow), confidence and Stale
badges, an icon-only ghost Re-derive button with the usage tooltip, and a collapsible
sources row with Missing context. Strings: `messages/en/intent.json`. A finding with
`scope: "out"` gets the "Outside PR scope" tag in `FindingCard`; the trace drawer shows
`prompt_assembly.intent` as its own block.

**Files changed focus.** `page.tsx` reads `?file=&line=` with `readFocus` (`[number]/helpers.ts`;
`setTab` drops both via `tabSearch`) → `DiffTab` (`focusFile` / `focusLine`; a file not
in the diff shows a note) → `DiffViewer focus` → `FileCard` opens, then scrolls to the
row `[data-new-line=N]` (highlighted by `CodeLine`) or to the card.

**Live runs.** Progress arrives over SSE (`useRunEvents`), never polling; on
completion the runs / reviews queries are invalidated.

## Before you change

- A contract the UI uses changed on the server? Port it into `src/vendor/shared/`
  by hand; the two copies are not synced automatically.
- A floating element inside the PR list must use a portal: the table card has
  `overflow: hidden` (see `FindingsCell`).
- Rows and accordion headers are click targets: stop propagation in nested
  interactive elements (portal events bubble through React too).
