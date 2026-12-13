# Project Context: implementation plan

Status: done · Spec: [`spec.md`](./spec.md) (SPEC-02) · Execution: single agent

Before editing, read: root `CLAUDE.md`; `server/CLAUDE.md`, `server/README.md`,
`server/docs/README.md`, `server/LEARNINGS.md`; `client/CLAUDE.md`, `client/README.md`,
`client/docs/README.md`, `client/LEARNINGS.md`, `client/src/vendor/ui/README.md`;
`reviewer-core/README.md` (to confirm the `specs` slot, no edits); `TESTING.md`;
skills `.claude/skills/onion-architecture` (server module) and
`.claude/skills/react-code-organization` (client).

## Decisions

The user asked for the simplest option everywhere, so no question round was held.
Every choice below was made on that basis.

- D1 Execution: **single agent**. The work is a strict chain (schema → contracts →
  server → client contracts → client), the client depends on the final contract
  shape, and the shared files (both contract copies, `container.ts`, i18n files)
  would need one owner anyway. Parallel streams would save little.
- D2 Routes (final names):
  - `GET /repos/:id/context` → `ContextDocList`
  - `GET /repos/:id/context/file?path=` → `SpecFile` with `content`
  - `GET|PUT /agents/:id/context?repo_id=` → `ContextAttachments`
  - `GET|PUT /skills/:id/context?repo_id=` → `ContextAttachments`

  All are in one new module, `modules/context`.
- D3 Schema: both tables go in a new file, `server/src/db/schema/context-docs.ts`.
  The existing `context.ts` holds the repo-intel tables, so mixing them in would
  make it harder to read.
- D4 `EXCLUDED_DIRS`: modules may not import from another module's folder, so
  `platform/container.ts` (the composition root, which already imports module files)
  imports `EXCLUDED_DIRS` from `modules/repo-intel/constants.ts` and passes it into
  the context service deps. No file moves. The list is applied literally: the
  repo-intel "first-party `src/**/vendor`" exception is not copied (AC-1 names only
  `EXCLUDED_DIRS`).
- D5 The Markdown extension match and the category segment match are case-insensitive
  (`README.MD`, `Docs/`). Categories look at directory segments only. `LEARNINGS.md`
  is matched against the file name, also case-insensitively.
- D6 Path validation (AC-32) is one Zod schema, `ContextPath`. It rejects a value
  that is empty, longer than 512 characters, starts with `/` or `\`, starts with a
  drive letter (`C:`), contains the substring `..` (literal, as written in the spec),
  contains `\0`, or does not end in `.md` / `.mdx`. `ContextAttachmentsInput` also
  rejects duplicate paths with 422; without that check the PK would raise a 500. The
  file route uses the same `ContextPath`, so it cannot read non-Markdown files such
  as `.env` from the clone.
- D7 No clone: `GET /repos/:id/context` returns 200
  `{ cloned: false, docs: [], truncated: false, total_tokens: 0, missing: [] }`, not
  an error. The page and the tabs show the "not cloned" empty state when
  `cloned === false` (AC-11). The file route returns 404 when there is no clone.
- D8 Missing attachments are computed against the **returned** (possibly truncated)
  list, both on the server (`ContextDocList.missing`, AC-30) and in the tab (AC-29,
  client-side `!docs.has(path)`). The two views therefore always agree. In a repo
  with more than 2,000 docs, a path beyond the cap is flagged as missing (see Risks).
- D9 `SpecFile` gains `tokens`, `category`, `used_by_agents` and
  `used_by_agent_names: string[]`. All are `.nullish()` so old payloads still parse.
- D10 Inheritance and dedupe (AC-35) live in one pure function,
  `resolveDocList(own, inherited)` in `modules/context/helpers.ts`. The run executor
  uses it at run time, and `GET /agents/:id/context` uses it to return `effective`.
  The client does not reimplement it; the footer (AC-23) sums tokens over `effective`.
- D11 Reading, truncation and budgeting run in the context module
  (`ContextService.buildRunSpecs`), reached through `container.context`. The run
  executor only logs the returned notes, passes `specs`, and fills the trace.
- D12 Truncation (AC-39) applies to the whole entry text (`path: …` line + blank
  line + content). It binary-searches the longest character prefix whose
  `tokenizer.count` is ≤ 20,000, then appends `\n[truncated by DevDigest]`. This
  needs no `Tokenizer` interface change. The block budget (AC-40) is the running sum
  of per-entry token counts. The `<untrusted>` wrapper tags are not counted, so
  `specs_tokens` can slightly exceed 50,000.
- D13 Budget-skipped and truncated documents get a run-log line only (spec
  Non-goals). They are in neither `specs_read` nor `specs_missing`.
- D14 On the failure and cancel path after context resolution, the trace stores
  `specs_read` and `specs_missing` from the resolved context, and
  `prompt_assembly.specs_tokens: null`, because no block was assembled into a stored
  `prompt_assembly`. A failure before context resolution (the diff load, the
  provider) stores `specs_read: []` and no `specs_missing`, as today.
- D15 Attachment saves are **not optimistic**. The tab disables its controls while
  the save is pending (AC-20) and shows the server result. `onSuccess` invalidates the
  attachment query and `["context", "docs", repoId]` (used-by counts, missing notice).
  Following the client LEARNINGS (2026-12-06), mutations are called from the tab
  component, which stays mounted. Invalidation lives in the hook's `onSuccess`, not
  in per-call callbacks.
- D16 Shared client code goes in `src/components/`, because it is used by three
  routes:
  - `context-doc-preview/DocPreview.tsx`: the Markdown preview, header with tokens
    and used-by;
  - `context-attach/ContextAttachList.tsx`: rows, checkbox, drag, ↑/↓, missing
    badge, filter, footer;
  - `context-attach/CategoryBadge.tsx`.

  The `moveTo` / `moveBy` / `toggleLink` helpers move from `SkillsTab/helpers.ts` to
  `src/lib/reorder.ts`, and `SkillsTab` imports them from there.
- D17 Tree: folders are always expanded and indented, with no collapse state. No
  document is selected initially, so the preview shows a hint. The selection is local
  state, not a URL param. The tooltips (agent names, long paths) use the native
  `title` attribute.
- D18 The nav item does not exist yet: `client/src/vendor/ui/nav.ts` has no `context`
  entry, contrary to the spec's Problem section. Add
  `{ key: "context", label: "Project Context", icon: "FileText", href: "/repos/:repoId/context" }`
  to the `SKILLS LAB` group, with no `g` shortcut.
- D19 Strings:
  - page strings and the shared row strings (`attach.*`, `preview.*`) go in
    `messages/en/context.json`;
  - tab-specific strings go in `agents.json` (`editor.tabs.context`, `context.*`) and
    `skills.json` (`detail.tabs.context`, `context.*`);
  - trace strings go in `runs.json`.

  The legacy `context.json` keys (`mode`, `editor`, `reindex`, …) are left in place
  and not used.
- D20 No seed change. The seed repo has `clone_path = null`. No new e2e flow; the
  client component tests and the server integration test cover the journeys. No MCP
  or `reviewer-core` change.
- D21 Token counts use `container.tokenizer` everywhere: list, run budget,
  `specs_tokens`. There is no cache, per the spec's NFR.

## Not in this plan

- Everything in the spec Non-goals: editing, create/upload, coverage ring, indexing
  and `/context/reindex`, Evals/Stats/CI tabs, PR-head reads, skill versioning for
  attachments, MCP, `reviewer-core` changes, configurable budgets, per-agent
  exclusion of inherited docs, `specs_skipped`.
- A `.gitignore`-aware walk. The spec names only `EXCLUDED_DIRS`.
- A `Tokenizer.truncate` adapter method. D12 uses `count` only.
- An e2e flow (D20).
- Spec text to fix later (not edited by this plan): the spec says the "Project
  Context" nav item already exists. It does not (D18). Only the `/context` path
  matcher in `app-shell/helpers.ts` and the `shell.json` label exist.

## Phases

### Phase 1: schema + migration

1. **`server/src/db/schema/context-docs.ts`** (new):
   - `agentContextDocs` = `agent_context_docs(agent_id uuid → agents.id cascade,
     repo_id uuid → repos.id cascade, path text not null, position int not null)`,
     PK `(agent_id, repo_id, path)`;
   - `skillContextDocs` = `skill_context_docs(skill_id → skills.id cascade, repo_id →
     repos.id cascade, path, position)`, PK `(skill_id, repo_id, path)`;
   - an index on `repo_id` for each, for the per-repo usage and missing queries.

   Covers spec Module interaction and the edge case "deleted → cascade".
2. **`server/src/db/schema.ts`**: re-export the new file.
3. Run `cd server && pnpm db:generate`, review the generated SQL (two `CREATE TABLE`,
   FKs with `ON DELETE CASCADE`, no other diffs), then `pnpm db:migrate`.

**Checkpoint:** `cd server && pnpm typecheck`

### Phase 2: contracts (server copy, canonical)

1. **`server/src/vendor/shared/contracts/platform.ts`** (section "Project Context"):
   - `ContextCategory = z.enum(['specs','docs','insights','other'])`.
   - `SpecFile` += `tokens: int.nullish()`, `category: ContextCategory.nullish()`,
     `used_by_agents: int.nullish()`, `used_by_agent_names: z.array(z.string()).nullish()`
     (AC-2, AC-5).
   - `ContextPath`: the refined string from D6 (AC-32).
   - `ContextMissingAttachment = { path, owner_kind: 'agent'|'skill', owner_id,
     owner_name }` (AC-30).
   - `ContextDocList = { cloned: boolean, docs: SpecFile[], truncated: boolean,
     total_tokens: int, missing: ContextMissingAttachment[] }` (AC-1, AC-4, AC-11,
     AC-15, AC-30).
   - `ContextAttachment = { path, skill_id: string.nullish(), skill_name:
     string.nullish() }` (one inherited row, AC-25).
   - `ContextAttachments = { repo_id, attached: string[], inherited:
     ContextAttachment[], effective: string[] }`. For a skill, `inherited` is `[]` and
     `effective` equals `attached`.
   - `ContextAttachmentsInput = { paths: z.array(ContextPath).max(50) }`, refined to
     have no duplicates (AC-32, AC-33).
   - Constants `CONTEXT_MAX_ATTACHMENTS = 50`, `CONTEXT_MAX_PATH = 512`.
2. **`server/src/vendor/shared/contracts/trace.ts`**:
   - `PromptAssembly.specs_tokens: z.number().int().nullish()`;
   - `RunTrace.specs_missing: z.array(z.string()).nullish()` (AC-43, AC-47).
3. **`server/src/vendor/shared/index.ts`**: update the header comment if the barrel
   lists names. The exports already flow through `contracts/platform`.

**Checkpoint:** `cd server && pnpm typecheck && cd ../reviewer-core && npm run typecheck`

### Phase 3: server module `modules/context`

The shape follows `modules/conventions` (LEARNINGS 2026-12-06): ports in
`service.ts`, Drizzle in `repository.ts`, a factory in `index.ts`, and a container
getter.

1. **`server/src/modules/context/constants.ts`**:
   - `MAX_DOC_BYTES = MAX_CHECKOUT_FILE_BYTES` (2 MB, re-used from
     `platform/contained-read.ts`);
   - `MAX_LISTED_DOCS = 2000`;
   - `MAX_DOC_TOKENS = 20_000`;
   - `MAX_BLOCK_TOKENS = 50_000`;
   - `TRUNCATION_MARKER = '[truncated by DevDigest]'`;
   - `DOC_EXTENSIONS = ['.md', '.mdx']`.
2. **`server/src/modules/context/helpers.ts`** (pure, unit-tested):
   - `categoryOf(path): ContextCategory`: AC-3 rules in order, per D5.
   - `resolveDocList(own: string[], inherited: {path}[]): string[]`: own first, then
     inherited in the given order, first occurrence wins (AC-35).
   - `specEntry(path, content) => \`path: ${path}\n\n${content}\`` (AC-37).
   - `truncateToTokens(text, max, count): { text, truncated }`, per D12 (AC-39).
   - `applyBudget(entries: {path, text}[], max, count)`: returns
     `{ sent, skipped, tokens }`. The first entry that would push the sum over `max`
     is skipped, and so is every entry after it (AC-40).
   - `isDocFile(name)`: extension check, per D5.
3. **`server/src/modules/context/walk.ts`**:
   - `listDocFiles(root, excludedDirs): Promise<{ path, size }[]>` is a recursive
     `readdir({ withFileTypes })`. It skips symlinks, skips excluded directory names,
     keeps `isFile()` entries with a doc extension, `stat`s each one and drops files
     over `MAX_DOC_BYTES`, uses POSIX relative paths, and returns the full list sorted
     by path (AC-1).
   - The caller slices to 2,000 (AC-4).
   - An unreadable directory is skipped, the same as `repo-intel/pipeline/walk.ts`.
4. **`server/src/modules/context/repository.ts`**: `DrizzleContextRepository`. Every
   read is workspace-scoped through joins on `agents.workspace_id`,
   `skills.workspace_id` and `repos.workspace_id`.
   - `findRepo(ws, repoId) → { clonePath } | undefined`
   - `findAgent(ws, id) → { id } | undefined`; `findSkill(ws, id) → { id } | undefined`
   - `agentDocs(agentId, repoId) → string[]` (by `position`); `skillDocs(skillId,
     repoId) → string[]`
   - `inheritedDocs(agentId, repoId) → { path, skillId, skillName }[]`:
     `agent_skills` ⋈ `skills` (enabled = true) ⋈ `skill_context_docs` (repo_id),
     ordered by `agent_skills.order`, then `position` (AC-25, AC-35).
   - `replaceAgentDocs(agentId, repoId, paths)` and `replaceSkillDocs(...)`: delete,
     then insert with `position = index`, in one transaction (AC-18, AC-19). Last
     write wins, as the spec's edge case accepts.
   - `repoUsage(ws, repoId) → { path, agentId, agentName }[]`: a `UNION` of direct
     agent rows and skill rows joined through `agent_skills` with enabled skills.
     Two queries grouped in JS are also fine. No N+1 (AC-5).
   - `repoAttachments(ws, repoId) → { path, ownerKind, ownerId, ownerName }[]`: all
     agent and skill rows for the repo (AC-30).
   - Skill rows are never written to `skills` or `skill_versions` (AC-28).
5. **`server/src/modules/context/service.ts`**: ports `ContextStore` (the repository
   methods above) and `ContextDeps { store, readFile, listFiles, excludedDirs,
   tokenizer: { count(text): number } }`. Class `ContextService`:
   - `listDocs(ws, repoId): ContextDocList`
     - throws `NotFoundError` when the repo is missing (AC-34);
     - when there is no clone, returns D7;
     - otherwise walks, slices to 2,000 and sets `truncated`;
     - for each doc: reads it with `readFile` (a null read is dropped from the
       list), counts tokens, sets `category`, and sets used-by data from `repoUsage`
       (distinct agent ids and names per path);
     - `total_tokens` = sum of the doc counts;
     - `missing` = `repoAttachments` whose path is not in the returned set (D8).
   - `readDoc(ws, repoId, path): SpecFile`: throws 404 when the repo is missing,
     there is no clone, or `readFile` returns null (AC-14). Otherwise returns
     `{ path, content, size, tokens, category }`.
   - `getAgentContext(ws, agentId, repoId)` and `setAgentContext(ws, agentId, repoId,
     paths)`: check that agent and repo are in the workspace, else 404 (AC-34).
     Return `{ repo_id, attached, inherited, effective: resolveDocList(...) }`.
   - `getSkillContext` / `setSkillContext`: the same, with `inherited: []`.
   - `buildRunSpecs(agentId, repo: { id, clonePath }): Promise<RunSpecs>`.
     `RunSpecs = { specs: string[], read: string[], missing: string[], tokens: number,
     notes: string[] }`.
     - No clone → returns an empty result, so the executor omits `specs` (AC-42).
     - Otherwise: `resolveDocList(agentDocs, inheritedDocs)` (AC-35) → `readFile`
       each path (AC-36); a null read goes to `missing` (AC-38) → `specEntry` →
       `truncateToTokens` (AC-39), with a note when truncated → `applyBudget`
       (AC-40), with a note per skipped path (AC-41).
     - Notes read `Project context: <path> truncated to 20000 tokens` and
       `Project context: <path> skipped — 50000-token block budget exceeded`.
6. **`server/src/modules/context/index.ts`**: `createContextService(deps)` plus the
   type export.
7. **`server/src/modules/context/routes.ts`**: `withTypeProvider<ZodTypeProvider>()`.
   Every handler calls `getContext` and passes `workspaceId`. Route-local schemas:
   `RepoQuery = z.object({ repo_id: z.string().uuid() })` and `FileQuery = z.object({
   path: ContextPath })`. Bodies use `ContextAttachmentsInput`, so Zod produces the
   422 for AC-32 and AC-33 before the handler runs.
   - `GET /repos/:id/context` (`params: IdParams`)
   - `GET /repos/:id/context/file` (`params: IdParams, querystring: FileQuery`)
   - `GET /agents/:id/context` and `PUT /agents/:id/context` (`querystring:
     RepoQuery`, PUT body)
   - `GET /skills/:id/context` and `PUT /skills/:id/context` (same shape)
8. **`server/src/platform/container.ts`**: add `private _context?: ContextService` and
   a `get context()` getter that builds `createContextService({ store: new
   DrizzleContextRepository(this.db), readFile: readContainedFile, listFiles:
   listDocFiles, excludedDirs: EXCLUDED_DIRS, tokenizer: this.tokenizer })`, per D4.
   It reads `this.tokenizer` lazily so the `ContainerOverrides.tokenizer` test hook
   still applies.
9. **`server/src/modules/index.ts`**: import `context from './context/routes.js'` and
   register it.

**Checkpoint:** `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`

### Phase 4: run executor

1. **`server/src/modules/reviews/run-executor.ts`** `runOneAgent`:
   - Declare `let projectCtx: RunSpecs | undefined` before the `try`.
   - After the skills block and before `reviewPullRequest`, call
     `projectCtx = await this.container.context.buildRunSpecs(agent.id, { id:
     repo.id, clonePath: repo.clonePath })`. It runs outside the enrichment
     `budget()` (spec NFR "Run time").
   - Log each `projectCtx.notes` line with `runLog.info` (AC-41), then one summary
     line: `Project context: N read, M missing (T tokens)`, or `Project context: none
     attached` when there is nothing to send.
   - Pass `...(projectCtx.specs.length > 0 ? { specs: projectCtx.specs } : {})` to
     `reviewPullRequest` (AC-37, AC-42).
   - In the success trace:
     - `prompt_assembly.specs_tokens = outcome.assembly.specs ?
       this.container.tokenizer.count(outcome.assembly.specs) : null`;
     - `specs_read: projectCtx.read`;
     - `specs_missing: projectCtx.missing` (AC-43).
   - Add an optional `ctx?: RunSpecs` parameter to `traceFromBuffer`. It writes
     `specs_read: ctx?.read ?? []`, `specs_missing: ctx?.missing` (omitted when
     undefined) and `prompt_assembly.specs_tokens: null`. The catch branch passes
     `projectCtx` (D14). `failAll` passes nothing.
   - Keep the cancel check before the model call where it is.

**Checkpoint:** `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`

### Phase 5: server tests

1. **`server/test/context-helpers.test.ts`** (unit):
   - `categoryOf` with every rule plus precedence (`docs/specs/x.md` → `specs`,
     `insights/LEARNINGS.md` → `insights`, `src/LEARNINGS.md` → `insights`,
     `README.md` → `other`, case-insensitivity);
   - `resolveDocList` dedupe at the first position;
   - `truncateToTokens` with a char-count fake counter (stays at or under max, adds
     the marker, unchanged when under);
   - `applyBudget` (skips the overflowing entry and everything after it);
   - `ContextPath` accept and reject cases (absolute, `..`, NUL, `.txt`, 513
     characters, `C:\x.md`);
   - `ContextAttachmentsInput` with 51 paths and with duplicates.
2. **`server/test/context-walk.test.ts`** (unit, `mkdtemp`): finds `.md`, `.mdx` and
   `.MD`; skips `node_modules/`, `.git/`, `vendor/`, symlinked files and
   directories, `.txt`, and a file over 2 MB; returns the list sorted.
3. **`server/test/context-service.test.ts`** (unit, in-memory fake `ContextStore`,
   real `readContainedFile` on a `mkdtemp` clone, fake char counter), for
   `buildRunSpecs`:
   - order own → skills, dedupe;
   - a missing file goes to `missing` and the run continues;
   - a symlink escaping the clone counts as missing;
   - truncation note and marker;
   - budget skip notes;
   - no clone → empty result;
   - no attachments → empty result.

   For `listDocs`: the 2,000 cap gives `truncated: true` (write 2,001 tiny files),
   and used-by and missing are computed.
4. **`server/test/context.it.test.ts`** (integration, pattern from
   `test/skills.it.test.ts`: `startPg`, `seed`, `buildApp` with `MockLLMProvider`,
   `MockGitClient`, `MockEmbedder`). Create a `mkdtemp` clone with `specs/a.md`,
   `docs/b.md` and `LEARNINGS.md`, and insert a repo row with `clonePath` set to it.
   - `GET /repos/:id/context`: list, categories, tokens > 0, `used_by_agents` and
     names through a direct attachment and through an enabled linked skill, a
     disabled skill not counted, `missing` after deleting a file from the clone.
   - The seed repo (no clone) gives `cloned: false`.
   - `GET …/context/file?path=specs/a.md` returns 200 with content; a deleted file
     gives 404; `path=../x.md` gives 422.
   - `PUT/GET /agents/:id/context?repo_id=`: round trip with order; returns
     `inherited` and `effective`.
   - 422 for each AC-32 case and for 51 paths.
   - 404 for an agent, skill or repo id from another workspace: insert a second
     workspace row with its own agent, skill and repo.
   - `PUT /skills/:id/context` leaves `skills.version` and the `skill_versions` row
     count unchanged (AC-28).
   - Deleting the agent removes its `agent_context_docs` rows (cascade).
   - A review run with an attachment, an inherited skill doc and one stale path:
     - the user message contains `## Project context`, `<untrusted
       source="spec-0">` and `path: specs/a.md` in AC-35 order;
     - poll the trace until `prompt_assembly` exists (LEARNINGS 2026-12-06);
     - check `specs_read`, `specs_missing: ['specs/gone.md']` and `specs_tokens > 0`;
     - the run status is `done`.
   - A run for an agent with no attachments: no `## Project context`,
     `specs_tokens` null, `specs_read: []`.

**Checkpoint:** `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run .it.test` (Docker must be running; a green run without Docker did not exercise the DB)

### Phase 6: client contracts, hooks, shared helpers

1. **`client/src/vendor/shared/contracts/platform.ts`** and **`.../trace.ts`**: port
   the Phase 2 additions by hand (same field names, same `.nullish()`).
2. **`client/src/lib/hooks/context.ts`** (new):
   - `contextKeys = { docs: (repoId) => ["context","docs",repoId], file: (repoId,
     path) => ["context","file",repoId,path], agent: (id, repoId) =>
     ["context","agent",id,repoId], skill: (id, repoId) => ["context","skill",id,repoId] }`
   - `useContextDocs(repoId)`, `useContextFile(repoId, path | null)` (enabled when the
     path is set), `useAgentContext(agentId, repoId | null)`,
     `useSkillContext(skillId, repoId | null)`
   - `useSetAgentContext(agentId, repoId)` and `useSetSkillContext(skillId, repoId)`:
     `api.put` with `{ paths }`; `onSuccess` invalidates the own key and
     `contextKeys.docs(repoId)`. A skill save also invalidates `["context","agent"]`,
     so agents' inherited rows refresh (D15).

   Use type-only imports from `@devdigest/shared` (LEARNINGS 2026-12-06).
3. **`client/src/lib/hooks/core.ts`**: remove `useContextFiles`, `useReindexContext`
   and their now-unused `SpecFile` / `IndexStatus` imports. First grep for other
   importers (none were found at planning time).
4. **`client/src/lib/reorder.ts`** (new): move `toggleLink`, `moveTo`, `moveBy` here
   from `agents/[id]/_components/AgentEditor/_components/SkillsTab/helpers.ts`.
   `SkillsTab` and its test import from `@/lib/reorder`. Add `src/lib/reorder.test.ts`
   if the existing SkillsTab tests did not cover the helpers directly (D16).
5. **`client/src/lib/context.ts`** (new): `CONTEXT_CATEGORIES` mirror with
   `satisfies`, plus a vitest that compares it to the contract enum (LEARNINGS
   2026-12-06, runtime values not imported from shared). Add
   `formatTokensApprox(n) → "≈ 1,234 tokens"` only if no existing formatter fits.
   Check `RunCostBadge` helpers first (LEARNINGS 2026-11-29).

**Checkpoint:** `cd client && pnpm typecheck && pnpm test`

### Phase 7: Project Context page

1. **`client/src/vendor/ui/nav.ts`**: add the `context` nav item (D18). Add it to the
   `/showcase` only if the nav is rendered there.
2. **`client/src/app/repos/[repoId]/context/page.tsx`**: a thin page copied from
   `conventions/page.tsx` (`AppShell`, crumb, `RepoNotFound` guard) that renders
   `ContextWorkspace`.
3. **`client/src/app/repos/[repoId]/context/_components/ContextWorkspace/`**
   (`ContextWorkspace.tsx`, `helpers.ts`, `styles.ts`, test):
   - uses `useContextDocs(repoId)`;
   - states: loading → `Skeleton`; error → `ErrorState` with `onRetry=refetch`
     (AC-13); `cloned === false` → `EmptyState` "not cloned yet" (AC-11); empty
     `docs` → `EmptyState` "No Markdown documents found" (AC-12);
   - toolbar: title and a **Refresh** button that calls `refetch()` (AC-10). No
     edit, create, upload or delete controls (AC-9);
   - `truncated` → the note "showing first 2,000 files" (AC-4);
   - `missing.length > 0` → the notice "N missing attachments", listing `path — owner
     (agent|skill)` (AC-30);
   - left: `DocTree`. Right: `DocPreview` for the selected path, or a hint (D17);
   - footer: "{count} files · ≈ {tokens} tokens" from `docs.length` and
     `total_tokens` (AC-15).
4. **`.../context/_components/DocTree/`** (`DocTree.tsx`, `helpers.ts` with pure
   `buildTree(docs)` → nested folder nodes sorted by name, `styles.ts`, test):
   - indented folders, file rows with `CategoryBadge`;
   - names truncated with an ellipsis and a full-path `title`, rendered as text;
   - a click selects the file (AC-6).
5. **`client/src/components/context-doc-preview/DocPreview.tsx`** (+ `styles.ts`,
   test):
   - props `repoId`, `path` and the optional list `doc: SpecFile`, which carries
     tokens and used-by;
   - loads `useContextFile`; a 404 shows an inline "Document not found" (AC-14);
   - the header shows the path, "≈ N tokens" and "Used by N agents" with
     `title={names.join(", ")}` (AC-8);
   - the body is `<Markdown>` from `@devdigest/ui`, which has no raw HTML (no
     `rehype-raw`) and renders images as placeholders (AC-6, AC-7). The test asserts
     that `<script>` stays text and that an image renders `md-image-placeholder`.
6. **`client/src/components/context-attach/CategoryBadge.tsx`**: a `Badge` per
   category, with CSS-variable colours.
7. **`client/messages/en/context.json`**: add `page.*` (crumbs, refresh, truncated,
   footer, notCloned, noDocs, loadError, missingNotice, ownerAgent, ownerSkill,
   selectHint), `preview.*` (tokens, usedBy, notFound), `category.*` and `attach.*`
   (used in Phase 8).

**Checkpoint:** `cd client && pnpm exec next typegen && pnpm typecheck && pnpm test` (`typegen` is needed after adding a route, LEARNINGS 2026-12-06)

### Phase 8: Agent and Skill Context tabs

1. **`client/src/components/context-attach/ContextAttachList.tsx`** (+ `helpers.ts`,
   `styles.ts`, test). Props: `docs: SpecFile[]`, `attached: string[]`, `inherited?:
   ContextAttachment[]`, `effective: string[]`, `saving: boolean`, `onSave(paths)`.
   It reuses the `SkillsTab` markup and the helpers from `@/lib/reorder`.
   - `buildContextRows(docs, attached, filter)`: attached rows first in saved order,
     each with `missing = !docs.has(path)`, then unattached docs by path. The filter
     matches the path and only hides rows (AC-21, AC-22, AC-29).
   - Each row: drag handle (↑/↓ keys; attached rows only), `Checkbox` with the
     accessible label `attach.checkbox {path}`, path (ellipsis + `title`),
     `CategoryBadge`, "≈ N tokens" and a **Preview** button (AC-16, AC-19).
   - A missing row shows a "missing" badge. Its only control is the checkbox, which
     detaches it: no preview, no drag (AC-29).
   - All checkboxes and handles are `disabled={saving}` (AC-20).
   - A tick or untick calls `onSave(toggleLink(attached, path))` (AC-18). A drop or
     arrow key calls `onSave(moveTo|moveBy(...))` (AC-19).
   - Header: "{n} of {m} attached" and the filter input (AC-22).
   - When `inherited` is set, a read-only "From skills" group follows: each row
     shows the path and "from {skill}", plus a missing badge when it is not in the
     docs (AC-25).
   - Footer: "≈ {sum} tokens to the prompt", the sum of `tokens` over `effective`
     paths present in `docs` (AC-23).
   - Preview opens a `Modal` from `@devdigest/ui` that holds `DocPreview` (AC-24).
2. **`client/src/app/agents/[id]/_components/AgentEditor/_components/ContextTab/`**
   (`ContextTab.tsx`, test):
   - uses `useActiveRepo()`. With no `repoId`, it shows the message "Select a repo in
     the sidebar", with no list (AC-17);
   - otherwise loads `useContextDocs` and `useAgentContext`, with loading and error
     states; `cloned === false` shows the not-cloned empty state;
   - `agent.strategy === "map-reduce"` shows the warning that the block is sent with
     every per-file call (AC-31);
   - renders `ContextAttachList` with `saving = set.isPending`.
3. **`.../AgentEditor/constants.ts`**: add `{ key: "context", labelKey:
   "editor.tabs.context", icon: "FileText" }` to `TABS`. In **`AgentEditor.tsx`**,
   render `<ContextTab key={agent.id} agent={agent} />` for `tab === "context"`.
4. **`client/src/app/skills/_components/SkillEditor/_components/ContextTab/`**
   (`ContextTab.tsx`, test):
   - the same repo gating and states;
   - `ContextAttachList` without `inherited`;
   - "Used by {skill.linked_agents} agents" (AC-27);
   - a "Serializes as" `<pre>` holding `## Project context` followed by one attached
     path per line, in order (AC-26).
5. **`.../SkillEditor/constants.ts`**: `EDITOR_TABS` += `"context"`,
   `SAVED_ONLY_TABS` += `"context"`. In **`SkillEditor.tsx`**, render `<ContextTab
   skill={skill} />` when `tab === "context" && skill`.
6. Strings:
   - **`client/messages/en/agents.json`**: `editor.tabs.context`, `context.title`,
     `context.selectRepo`, `context.fromSkills`, `context.fromSkill`,
     `context.mapReduceWarning`, `context.loadError`.
   - **`client/messages/en/skills.json`**: `detail.tabs.context`, `context.title`,
     `context.selectRepo`, `context.usedBy`, `context.serializesAs`,
     `context.loadError`.

   Anchor each insert on its parent object (LEARNINGS 2026-11-30).

**Checkpoint:** `cd client && pnpm typecheck && pnpm test`

### Phase 9: run trace drawer

1. **`.../RunTraceDrawer/_components/TraceBody/TraceBody.tsx`**:
   - the specs `PromptBlock` gets `tokens={trace.prompt_assembly.specs_tokens}`
     (AC-44);
   - after "Specs read", add a "Specs missing" `Row`, rendered only when
     `trace.specs_missing?.length` (AC-46);
   - "Specs read" stays as is (AC-45).
2. **`client/messages/en/runs.json`**:
   - `trace.prompt.specs` → `"Project context — attached specs (untrusted)"`
     (AC-44);
   - add `trace.config.specsMissing: "Specs missing"`.
3. **`RunTraceDrawer.test.tsx`** (extend the existing `vi.hoisted` fixture):
   - a trace with `specs`, `specs_tokens`, `specs_read` and `specs_missing` renders
     the label, "≈ N", both rows, and the full text when expanded;
   - the existing legacy fixture (no `specs_missing`, no `specs_tokens`) still
     renders, with no "Specs missing" row (AC-47).

**Checkpoint:** `cd client && pnpm typecheck && pnpm test`

### Phase 10: docs

1. **`server/README.md`**: add `context` to the API map (`/repos/:id/context(/file)
   · /agents/:id/context · /skills/:id/context`).
2. **`server/docs/README.md`**: add a map row for `src/modules/context/` (`helpers.ts`
   pure, `walk.ts`, `service.ts` ports, `repository.ts`, `container.context`). Add a
   flow, "Project context at run time": executor → `buildRunSpecs` → `specs` slot →
   trace fields.
3. **`client/README.md`**: route map (`/repos/:repoId/context`, agent and skill
   Context tabs). **`client/docs/README.md`**: a map row (page, `components/context-*`,
   `lib/hooks/context.ts`) and a data flow.
4. **`docs/agent-prompts/README.md`**: the `## Project context` line describes
   attached repo documents (`path:` first line, caps 20k/50k).
5. Do not edit `spec.md` or any `specs/README.md`.

**Checkpoint:** all suites (see Finish).

## Requirement coverage

| Spec requirement | Plan step(s) | Test |
|---|---|---|
| AC-1 list md/mdx, excluded dirs, symlinks, >2 MB, sorted | 3.3, 3.5 `listDocs`, 3.8 | `context-walk.test.ts`; `context.it.test.ts` list |
| AC-2 path, size, tokens, category | 2.1 `SpecFile`, 3.5 | `context.it.test.ts` list |
| AC-3 category rules + precedence | 3.2 `categoryOf` | `context-helpers.test.ts` |
| AC-4 2,000 cap + `truncated` + page note | 3.5, 7.3 | `context-service.test.ts` (2,001 files); `ContextWorkspace.test.tsx` |
| AC-5 `used_by_agents` + names (direct + enabled skills) | 3.4 `repoUsage`, 3.5 | `context.it.test.ts` |
| AC-6 select → load → Markdown | 7.4, 7.5 | `ContextWorkspace.test.tsx`, `DocPreview.test.tsx` |
| AC-7 no raw HTML, images not loaded | 7.5 (UI kit `Markdown`) | `DocPreview.test.tsx` |
| AC-8 header path, tokens, used-by + tooltip | 7.5 | `DocPreview.test.tsx` |
| AC-9 no edit/create/upload/delete controls | 7.3 | `ContextWorkspace.test.tsx` (queries absent) |
| AC-10 Refresh refetches | 7.3 | `ContextWorkspace.test.tsx` (fetch count) |
| AC-11 no clone → empty state | D7, 3.5, 7.3, 8.2, 8.4 | `context.it.test.ts` (seed repo); `ContextWorkspace.test.tsx` |
| AC-12 no docs → empty state | 7.3 | `ContextWorkspace.test.tsx` |
| AC-13 list error → inline error + Retry | 7.3 | `ContextWorkspace.test.tsx` |
| AC-14 unreadable doc → 404 → inline not found | 3.5 `readDoc`, 7.5 | `context.it.test.ts`; `DocPreview.test.tsx` |
| AC-15 footer count + total tokens | 3.5 `total_tokens`, 7.3 | `ContextWorkspace.test.tsx` |
| AC-16 Context tab rows (checkbox, path, badge, tokens, Preview) | 8.1–8.5 | `ContextAttachList.test.tsx` |
| AC-17 no active repo → message | 8.2, 8.4 | Agent and Skill `ContextTab.test.tsx` |
| AC-18 tick saves full ordered list | 8.1, 6.2, 3.4 | `ContextAttachList.test.tsx` (PUT body); `context.it.test.ts` round trip |
| AC-19 drag / ↑↓ saves order; unattached not draggable | 8.1, 6.4 | `ContextAttachList.test.tsx` |
| AC-20 controls disabled while saving | 8.1, D15 | `ContextAttachList.test.tsx` (deferred fetch) |
| AC-21 attached first in order, then by path | 8.1 `buildContextRows` | `ContextAttachList.test.tsx` / helpers test |
| AC-22 "N of M attached" + path filter | 8.1 | `ContextAttachList.test.tsx` |
| AC-23 footer total of what reaches the prompt | D10, 3.5 `effective`, 8.1 | `ContextAttachList.test.tsx`; `context.it.test.ts` (`effective`) |
| AC-24 Preview in modal, same renderer | 8.1, 7.5 | `ContextAttachList.test.tsx` |
| AC-25 "From skills" read-only group with skill name | 3.4 `inheritedDocs`, 8.1, 8.2 | Agent `ContextTab.test.tsx`; `context.it.test.ts` |
| AC-26 Skill "Serializes as" | 8.4 | Skill `ContextTab.test.tsx` |
| AC-27 Skill "Used by N agents" | 8.4 | Skill `ContextTab.test.tsx` |
| AC-28 skill version unchanged on save | 3.4 (separate table) | `context.it.test.ts` |
| AC-29 stale attachment row, detach only | D8, 8.1 | `ContextAttachList.test.tsx` |
| AC-30 page notice with paths + owners | 3.4 `repoAttachments`, 3.5, 7.3 | `context.it.test.ts`; `ContextWorkspace.test.tsx` |
| AC-31 map-reduce warning | 8.2 | Agent `ContextTab.test.tsx` |
| AC-32 path validation 422 | D6, 2.1 `ContextPath`, 3.7 | `context-helpers.test.ts`; `context.it.test.ts` |
| AC-33 >50 paths 422 | 2.1 | `context-helpers.test.ts`; `context.it.test.ts` |
| AC-34 cross-workspace 404 | 3.5 | `context.it.test.ts` |
| AC-35 own → skills order, dedupe | 3.2 `resolveDocList`, 3.4, 3.5 | `context-helpers.test.ts`, `context-service.test.ts`, `context.it.test.ts` (prompt order) |
| AC-36 read via `readContainedFile` | 3.5, 3.8 | `context-service.test.ts` (symlink escape → missing) |
| AC-37 `path:` first line, `spec-<i>` label, `## Project context` | 3.2 `specEntry`, 4.1 | `context.it.test.ts` (user message) |
| AC-38 unreadable → skip + `specs_missing`, run continues | 3.5, 4.1 | `context-service.test.ts`; `context.it.test.ts` |
| AC-39 truncate at 20k + marker | 3.2, 3.5, D12 | `context-helpers.test.ts`, `context-service.test.ts` |
| AC-40 50k block budget skip rest | 3.2 `applyBudget`, D12 | `context-helpers.test.ts`, `context-service.test.ts` |
| AC-41 run-log line per truncated/skipped | 3.5 notes, 4.1 | `context-service.test.ts` (notes) |
| AC-42 nothing attached / no clone → `specs` omitted | 3.5, 4.1 | `context-service.test.ts`; `context.it.test.ts` (no-attachment run) |
| AC-43 trace `specs_read`, `specs_missing`, `specs_tokens` | 2.2, 4.1, D14 | `context.it.test.ts` |
| AC-44 drawer block label + tokens + full text | 9.1, 9.2 | `RunTraceDrawer.test.tsx` |
| AC-45 "Specs read" list | 9.1 (existing row) | `RunTraceDrawer.test.tsx` |
| AC-46 "Specs missing" list | 9.1 | `RunTraceDrawer.test.tsx` |
| AC-47 legacy traces render | 2.2 `.nullish()`, 9.1 | `RunTraceDrawer.test.tsx` (legacy fixture) |
| NFR compatibility: identical prompt without attachments | 4.1 conditional spread | `context.it.test.ts`; existing `reviews.it.test.ts` / `skills.it.test.ts` stay green |
| NFR security: loopback/CORS unchanged, reads via `readContainedFile` | 3.5, 3.8 | `context-service.test.ts` symlink case |
| NFR i18n | 7.7, 8.6, 9.2 | component tests render translated text |

## Risks

- **List latency (NFR, 3 s for 2,000 files / 20 MB).** js-tiktoken over 20 MB on
  every request may come close to the limit or exceed it. Mitigation: reads run
  sequentially but are cheap. If the integration run or a manual check with a large
  clone is slow, first parallelise reads in small batches (for example 16 at a time)
  inside `listDocs`. Do not add a cache or an index table (the spec forbids that).
  Record the measured number in LEARNINGS.
- **False "missing" flags in repos over 2,000 docs (D8).** These are rare. Accepted
  for simplicity and noted in the docs code map.
- **Trace saved after `done` (server LEARNINGS 2026-12-06).** The integration test
  polls the trace until `prompt_assembly` exists.
- **Client copy drift.** Phase 6.1 ports the fields by hand. The `CONTEXT_CATEGORIES`
  mirror test catches enum drift. Client code never imports runtime values from
  shared.
- **Route conflict.** `/agents/:id/context` and `/skills/:id/context` are registered
  from the context module, not from agents or skills. Fastify rejects a duplicate
  route at boot, so `buildApp` in any integration test exposes a clash at once.
- **The block exceeds 50,000 by its wrapper tokens (D12).** This is small and
  documented. `specs_tokens` reports the real count.
- **Map-reduce cost multiplication.** Only a warning is shown (AC-31), as the spec
  requires.
- **Moving the reorder helpers.** The existing `SkillsTab` tests must stay green in
  Phase 6.

## Finish

1. Run every command:
   - `cd server && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run .it.test`
     (with Docker running)
   - `cd client && pnpm exec next typegen && pnpm typecheck && pnpm test`
   - `cd reviewer-core && npm run typecheck && npm test` (the contracts changed under
     it)
   - `cd mcp && pnpm typecheck && pnpm test` (sanity check; no MCP change)
2. Manual check with `./scripts/dev.sh` on a cloned repo:
   - open Project Context, select a doc, check the tooltip;
   - attach two docs to an agent, reorder them, attach one to a linked skill;
   - run a review, open the trace drawer: the block, its tokens, "Specs read";
   - delete a doc in the clone: the stale row in the tab, the page notice, "Specs
     missing" in the next run.
3. Run the `engineering-insights` skill for `server` and `client`, which appends to
   their `LEARNINGS.md`. Run it for `reviewer-core` too, but only if something about
   the `specs` slot was learned.
4. The spec Status (`approved` → `done`) and the stale "nav item already exists"
   wording are left to the spec owner. Set this plan's Status to `done` when the
   checks pass.
