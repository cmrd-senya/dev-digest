# Learnings: client

Notes left by earlier sessions for the next one. Append-only: add entries at the end
of a section, never rewrite existing ones. Entries are drafts until a human has
reviewed them. Written by the `engineering-insights` skill.

## What Works

- 2026-11-29: To make a module-level `vi.mock` return different data per test, keep the data in `vi.hoisted(() => ({ trace: ... }))` and reset it in `afterEach`. A plain `let` is not reliably usable inside the hoisted factory. (`RunTraceDrawer/RunTraceDrawer.test.tsx:23`, `current`)
- 2026-12-06: To test a feature through its real hooks, stub only the network: `vi.stubGlobal("fetch", ...)` routing on `${method} ${pathname}` to canned `Response`s, render inside a fresh `QueryClient` with `retry: false`, and assert on the recorded calls. A deferred promise in one route holds a request open to test what happens mid-flight. (`src/app/repos/[repoId]/conventions/_components/ConventionsWorkspace/ConventionsWorkspace.test.tsx:61`, `src/app/skills/_components/SkillEditor/SkillEditor.restore.test.tsx:44`)

## What Doesn't Work

- 2026-11-29: Do not query a toggle button by an end-anchored accessible name like `/CRITICAL$/` when its `aria-label` changes with state ("Filter by CRITICAL" vs "Clear CRITICAL filter"): the query stops matching once the button is active. Scope with `within(getByRole("group", { name }))` and match `\bLEVEL\b`. (`FindingsPanel/FindingsPanel.test.tsx:58`, `counter`)
- 2026-11-30: Do not edit `messages/en/prReview.json` by matching a leaf line alone: `"filesCount": "{count} files"` exists in both `smartDiff` and `list`, so a first-match insert put the PR-list strings under `smartDiff` and `t("list.findings.*")` would have failed. Anchor on the parent object's keys. (`messages/en/prReview.json:114`, `list.filesCount`)
- 2026-12-02: Do not attach a `window` keydown listener inside a component that is mounted once per list item: `FindingsPanel` renders once per review run, so one `a` press accepted the focused finding in every open run. The parent picks a single active instance (`FindingsTab` → `ReviewRunAccordion active` → `shortcutsEnabled`) and only that one listens. (`src/app/repos/[repoId]/pulls/[number]/_components/FindingsPanel/FindingsPanel.tsx:54`, `shortcutsEnabled`)
- 2026-12-02: Do not save a form by sending every field it copied into `useState` on mount: a value changed elsewhere meanwhile (the agent list's `enabled` toggle) is reverted on Save. Send only `changedFields(initial, draft)`, and keep fields that other UI can change (like `enabled`) out of the draft, saved on toggle. (`src/app/agents/[id]/_components/AgentEditor/_components/ConfigTab/helpers.ts:30`, `changedFields`)
- 2026-12-06: Do not import runtime values (Zod schemas, constants) from `@devdigest/shared` in client code, only `import type`: `tsc` and vitest pass, but Next's webpack fails the page with "Can't resolve './contracts/findings.js'" because the vendored files use `.js` specifiers. Mirror the values in `src/lib/<concern>.ts` with `satisfies` and a vitest that compares them to the contract. (`src/lib/skills.ts:8`, `SKILL_TYPES`)
- 2026-12-06: Do not put a mutation whose `onSuccess` resets a parent's state in a child that can unmount mid-request (a tab): TanStack Query 5 skips per-call `mutate(vars, { onSuccess })` callbacks once the calling component unmounts, so switching tabs before the response left the Config draft stale and a later Save overwrote the restore. Call the mutation from the component that owns the state, which stays mounted. A test with a mocked hook cannot catch this, since the stub always calls back; use real hooks with a stubbed `fetch`. (`src/app/skills/_components/SkillEditor/SkillEditor.tsx:86`, `restore`; `SkillEditor.restore.test.tsx:65`)
- 2026-12-12: Do not wait for a repo resync only by watching `index-state.updatedAt` change: several resync outcomes never write a new row (no clone, failed enqueue that still returns 202, `REPO_INTEL_ENABLED=false`), so the button spun forever. Stop after a deadline and refetch anyway, and hide the button for reasons a resync cannot fix. (`src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/_components/BlastRadius/ResyncButton.tsx:19`, `ResyncButton`)

## Codebase Patterns

- 2026-11-29: Format USD and token counts only with `formatUsd` / `formatTokenPair` from `pulls/_components/RunCostBadge`. The trace drawer's old `formatTokens` was removed so every screen shows the same `8.2K→1.3K` and `$0.0013`, and `formatUsd(null)` returns `—`, never `$0.00`. (`pulls/_components/RunCostBadge/helpers.ts:11`)
- 2026-11-29: Adding a PR-list column takes three coordinated edits: a key in `COLUMN_KEYS`, a track in `GRID` (shared by the header and `PRRow`), and the cell in `PRRow`. If they drift, the header and rows go out of alignment. (`pulls/constants.ts:27`, `GRID`)
- 2026-11-29: Put an interactive element inside the `ReviewRunAccordion` header in a `span` with `onClick={e => e.stopPropagation()}`, because the whole header is a toggle button. (`ReviewRunAccordion.tsx:108`, cost badge)
- 2026-11-29: Any filter that shrinks `shown` in `FindingsPanel` must reset `focusIdx` to 0, because the global `keydown` handler uses `shown[focusIdx]` for `a`/`d` accept/dismiss and would act on a different card or nothing. (`FindingsPanel.tsx:46`, `useEffect(() => setFocusIdx(0), [severity, hideLow])`)
- 2026-11-29: Iterate severity levels with `SEVERITY_LEVELS` (contract enum `CRITICAL|WARNING|SUGGESTION`), not `Object.keys(SEV)`, because the UI token map `SEV` also has `INFO`, which no finding can have. (`FindingsPanel/constants.ts:21`, `SEVERITY_LEVELS`)
- 2026-11-30: A popover rendered with `createPortal` still bubbles React synthetic events to its React ancestors, so a click inside the PR-list preview reached `PRRow`'s `onClick` and navigated. Stop propagation on the portal root as well as on the trigger. (`pulls/_components/FindingsCell/FindingsPreview.tsx:43`, `FindingsPreview`)

- 2026-12-02: When removing a legacy component `index.ts`, check for default imports before switching importers to the source file: 20 of these barrels re-export `X as default`, and some callers rely on it (`import RunTraceDrawer from "./_components/RunTraceDrawer"`). Pointing such an import at `RunTraceDrawer.tsx` breaks unless that file also has a default export, so change it to a named import. (`src/app/repos/[repoId]/pulls/[number]/page.tsx:17`, `RunTraceDrawer`)

## Tool & Library Notes

- 2026-12-02: jsdom does not derive `isContentEditable` from the `contenteditable` attribute (it stays `false`), so a test of contenteditable handling must stub it with `Object.defineProperty(el, "isContentEditable", { value: true })`. (`src/app/repos/[repoId]/pulls/[number]/_components/FindingsPanel/helpers.test.ts:30`, `shouldHandleShortcut`)
- 2026-12-06: jsdom's `File` has no `arrayBuffer()` ("file.arrayBuffer is not a function" in a test); read uploads with `FileReader.readAsArrayBuffer`, which works in both jsdom and browsers. (`src/app/skills/_components/ImportSkillModal/helpers.ts:22`, `readFileBytes`)
- 2026-12-06: jest-dom `toHaveValue(expect.stringContaining(...))` fails even when the textarea contains the text; read `(el as HTMLTextAreaElement).value` and use `toContain`. (`src/app/repos/[repoId]/conventions/_components/CreateSkillModal/CreateSkillModal.test.tsx:105`)
- 2026-12-06: `Tabs` from `@devdigest/ui` renders plain `<button>`s with no `role="tab"`, so `getByRole("tab", ...)` finds nothing; query `getByRole("button", { name })`. (`src/vendor/ui/kit/Tabs.tsx:25`; `src/app/skills/_components/SkillEditor/SkillEditor.test.tsx:84`)

## Recurring Errors & Fixes

- 2026-11-29: "Removing a style property during rerender (borderColor) when a conflicting property is set (border)": a base style used the `border` shorthand while the active-state style added `borderColor`. Use longhands only (`borderWidth`/`borderStyle`/`borderColor`, `backgroundColor`) in any style that is merged with state overrides; a rerender test with `vi.spyOn(console, "error")` catches it. (`FindingsPanel/SeverityCounters/styles.ts:14`, `counter`)
- 2026-12-02: "Updating a style property during rerender (borderColor) when a conflicting property is set (borderLeftColor)": `borderColor` is itself a shorthand of the four side colors, so it cannot be combined with `borderLeftColor` either. When one side differs, set all four per-side colors (`borderTopColor`, `borderRightColor`, `borderBottomColor`, `borderLeftColor`). Supersedes the 2026-11-29 entry on border longhands (which lists `borderColor` as safe). (`src/app/repos/[repoId]/pulls/[number]/_components/FindingCard/styles.ts:11`, `card`)
- 2026-12-06: "Type '"/skills"' does not satisfy the constraint 'AppRoutes'" from `.next/types/validator.ts` after adding a route: the generated route types are stale; run `pnpm exec next typegen` before `pnpm typecheck`. (no code location)

## Session Notes

- 2026-11-29: Run Cost Badge: added `RunCostBadge` (compact/full) to the PR list Cost column, the Review runs header and the trace drawer's COST stat; ported `cost_usd` contract fields into `src/vendor/shared`.
- 2026-11-29: Severity Counters: added `SeverityCounters` (count + toggle filter per severity) to `FindingsPanel`, client-only; `visibleFindings` takes an optional severity. Spec and plan in `specs/severity-counters/`.
- 2026-11-30: PR Findings Column: added `FindingsCell` + `FindingsPreview` (portal hover card) to the PR list, fed by the new `PrMeta.findings`. Spec: `docs/features/pr-findings-column/`. Also added `docs/` and `specs/` to the package.
- 2026-12-02: React Code Organization: researched sources (`docs/research/react-frontend-architecture/`) and added the `react-code-organization` skill; new code adds no `index.ts` barrels.
- 2026-12-02: Client P0 fixes from `docs/audits/2026-12-02-best-practices/`: shortcuts scoped to one active run and ignoring chords; ConfigTab saves only changed fields and toggles `enabled` directly; trace drawer gets `running`; `parsePatch` skips `\ No newline`; `repoIdFromPath` survives malformed escapes; FindingCard border warning fixed.
- 2026-12-06: Skills: `/skills` + `/skills/:id` (list, Config/Preview editor, import modal), Agent editor Skills tab (checkbox = link, drag/arrow reorder), skill counts on cards, skills tokens in the trace. Spec: `docs/features/skills/`.
- 2026-12-06: Conventions page `/repos/:repoId/conventions` (cards with accept/reject/edit, Create skill modal → `type: convention`, `source: extracted`) and the skill editor's Versions tab (history, line diff vs current, restore, change note in Config). Specs: `docs/features/conventions-extractor/`, `docs/features/skill-versions/`.
- 2026-12-12: Blast Radius block on the PR Overview tab (`OverviewTab/_components/BlastRadius/`, `lib/hooks/blast.ts`, `messages/en/blast.json`): summary, collapsible symbols with GitHub caller links, endpoint and cron chips, degraded badge + Resync. Spec: `docs/features/blast-radius/`.

## Open Questions
