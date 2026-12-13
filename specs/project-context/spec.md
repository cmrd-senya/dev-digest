# Spec: Project Context
Spec ID: SPEC-02
Status: approved
Supersedes: —
Designs: mockups passed at call time: `6.png` (Project Context page), `7.png` (Agent editor → Context tab), `8.png` (Skill editor → Context tab with "Serializes as"), `9.png` (run trace drawer, Prompt assembly). Mockup elements dropped or simplified are listed under Non-goals.

## Проблема й користувач

A DevDigest user (a developer who reviews PRs with their own agents) keeps
specs, PRDs, architecture notes and incident write-ups as Markdown inside the
imported repo. Today an agent never sees them: the review prompt contains the
agent prompt, skills, the repo skeleton, callers and the diff, but no project
documents. The reviewer cannot check a PR against "rate-limited responses MUST
return 429" because it has never read that requirement.

The engine already has an unused slot for this. `reviewer-core` `assemblePrompt`
accepts `specs?: string[]`, wraps each one with `wrapUntrusted()` and renders a
`## Project context` section. The run trace has `prompt_assembly.specs` and
`specs_read`, and the trace drawer renders both. But the server always sends
nothing and writes `specs_read: []`. The client has a "Project Context" label
in `shell.json` and a `/context` path matcher (but no entry in
`vendor/ui/nav.ts`), and an unused `useContextFiles` hook that points at an API route that does
not exist.

The user needs to:
- browse the repo's Markdown documents;
- attach chosen documents to agents and skills, in order;
- see how many tokens this adds;
- find in the run trace exactly what was sent.

## Goals / Non-goals

Goals:
- A view-only **Project Context** page per repo: a file tree of the repo's
  Markdown documents on the left and a rendered preview on the right.
- A **Context** tab in the Agent editor and in the Skill editor. It attaches
  documents of the active repo with checkbox, path, category badge, token
  estimate and preview, and the order is changed by drag-and-drop or the
  keyboard.
- Agents inherit the documents of their linked, enabled skills.
- Token estimates per document and in total.
- At run time the server reads the attached documents from the clone and passes
  them to the existing `specs` slot, so they reach the prompt as an untrusted
  `## Project context` block.
- The run trace records which documents were sent, which were missing and how
  many tokens the block cost, and the drawer shows the full block.

Non-goals:
- **Editing documents** (the mockup's Preview/Edit toggle). Clones under
  `server/clones/` are a read-only mirror. `SimpleGitClient.sync()` runs
  `fetch` + `reset --hard origin/<default_branch>`, so any local edit would be
  wiped at the next sync. It would never reach git or GitHub, and the root
  `CLAUDE.md` forbids editing clones. Real editing would need commit and push to
  the remote, which is a separate feature. The page is view-only.
- Creating files or folders and uploading files (the toolbar buttons +, folder
  and upload in `6.png`).
- A coverage score (the "78 COVERAGE" ring in `6.png`). Only "Used by N agents"
  is shown.
- Embedding or chunk indexing of documents (the footer "Indexed: 12 files ·
  1,240 chunks" in `6.png`). Neither `code_chunks` nor `IndexStatus` /
  `/context/reindex` is used.
- The Agent editor tabs Evals, Stats and CI shown in `7.png`.
- Reading documents from the PR head commit.
- A new skill version when a skill's attachments change.
- An MCP tool for project documents.
- Changes to `reviewer-core`. The existing `specs` slot is used as is.
- Configurable token budgets. The 20,000-per-document and 50,000-per-run caps
  are fixed constants in code, with no per-agent or Settings option.
- Excluding a single inherited document for one agent. Documents from a skill
  are inherited all or nothing. To drop one, detach it from the skill or unlink
  the skill.
- A dedicated trace field for truncated or budget-skipped documents (such as
  `specs_skipped`). They are recorded as run-log lines only. `specs_missing`
  stays the only new trace list besides `specs_read`.

## User stories

1. As a developer, I open Project Context for the active repo, see every
   Markdown document as a tree and read one rendered, so I know what the project
   has documented.
2. As a developer, I open an agent's Context tab, tick `specs/public-api.md` and
   `specs/security-baseline.md` and drag them into order, so the agent reviews
   PRs against those requirements.
3. As a developer, I attach documents to a skill, so every agent that uses the
   skill gets them without attaching them one by one.
4. As a developer, I see "≈ N tokens" per document and the total, so I know how
   much each prompt grows before I run a review.
5. As a developer, I open the run trace and expand "Project context — attached
   specs (untrusted)", so I can read exactly what the model received and which
   paths were read or missing.
6. As a developer, when an attached document was deleted or renamed in the repo,
   the run still finishes, and both the trace and the Context tab tell me which
   attachment is stale.

## Acceptance criteria (EARS)

Listing and preview

- **AC-1** КОЛИ the client requests the document list of a repo, the server
  повинна (shall) return every regular `*.md` and `*.mdx` file in the repo's
  clone working tree, skipping the repo-intel `EXCLUDED_DIRS`, symlinks, and
  files over 2 MB, sorted by path.
- **AC-2** Each listed document повинна (shall) carry its repo-relative path,
  size in bytes, a token estimate counted with `container.tokenizer`, and a
  category.
- **AC-3** The server повинна (shall) assign the category from the path:
  - `specs` when a directory segment is `specs` or `spec`;
  - `docs` when a segment is `docs` or `doc`;
  - `insights` when a segment is `insights` or the file name is `LEARNINGS.md`;
  - `other` in every other case.
  When several rules match, the first rule in this order wins.
- **AC-4** ЯКЩО the clone holds more than 2,000 matching files, ТОДІ the server
  повинна (shall) return the first 2,000 by path and a `truncated: true` flag,
  and the page повинна (shall) show "showing first 2,000 files".
- **AC-5** Each listed document повинна (shall) carry `used_by_agents`: the
  number of distinct agents (enabled or not) that have it attached for this repo
  directly or through a linked, enabled skill. It also carries the names of
  those agents.
- **AC-6** КОЛИ the user selects a document in the tree, the Project Context
  page повинна (shall) load its content and render it with the UI kit
  `Markdown` component.
- **AC-7** The preview повинна (shall) render with raw HTML disabled and show
  external images as links instead of loading them.
- **AC-8** The preview header повинна (shall) show the path, "≈ N tokens" and
  "Used by N agents", where N comes from AC-5. A tooltip lists the agent names.
- **AC-9** The Project Context page повинна (shall) have no edit, create, upload
  or delete controls.
- **AC-10** КОЛИ the user clicks Refresh on the page, the client повинна (shall)
  refetch the document list.
- **AC-11** ЯКЩО the repo has no clone (`clone_path` is null), ТОДІ the page
  повинна (shall) show an empty state saying the repo is not cloned yet,
  instead of an error.
- **AC-12** ЯКЩО the clone has no matching files, ТОДІ the page повинна (shall)
  show an empty state saying that no Markdown documents were found.
- **AC-13** ЯКЩО the document list request fails, ТОДІ the page повинна (shall)
  show an inline error state with Retry.
- **AC-14** ЯКЩО the selected document can no longer be read (deleted after a
  resync, refused by `readContainedFile`), ТОДІ the content request повинна
  (shall) return 404, and the page shows an inline "document not found" state.
- **AC-15** The page footer повинна (shall) show the number of listed files and
  their total token estimate.

Attaching (Agent and Skill Context tabs)

- **AC-16** The Agent editor and the Skill editor повинні (shall) each have a
  Context tab. It lists the documents of the active repo, with a checkbox, the
  path, the category badge, "≈ N tokens" and a Preview button on each row.
- **AC-17** ПОКИ no repo is active in the sidebar, the Context tab повинна
  (shall) show a message asking the user to select a repo, and no list.
- **AC-18** КОЛИ the user ticks or unticks a row, the client повинна (shall)
  save the full ordered list of attached paths for that agent or skill and that
  repo at once.
- **AC-19** КОЛИ the user drops an attached row onto another attached row, or
  presses ↑/↓ on a focused row handle, the client повинна (shall) save the new
  order at once. Unattached rows cannot be dragged.
- **AC-20** ПОКИ an attachment save is in flight, the Context tab повинна (shall)
  disable its checkboxes and drag handles.
- **AC-21** The Context tab повинна (shall) show attached rows first, in their
  saved order, then the unattached documents by path.
- **AC-22** The tab header повинна (shall) show "N of M attached" and a filter by
  path that hides rows without changing the saved order.
- **AC-23** The tab footer повинна (shall) show the total token estimate of the
  documents that would reach the prompt for this agent or skill in this repo.
- **AC-24** КОЛИ the user clicks Preview on a row, the tab повинна (shall) open
  the rendered document in a panel or modal, with the same renderer as AC-6 and
  AC-7.
- **AC-25** The Agent Context tab повинна (shall) list the documents inherited
  from the agent's linked, enabled skills in a separate read-only "From skills"
  group. Each of these rows names its skill.
- **AC-26** The Skill Context tab повинна (shall) show a "Serializes as" preview:
  the `## Project context` heading followed by the attached paths in order.
- **AC-27** The Skill Context tab повинна (shall) show "Used by N agents", where
  N is the skill's `linked_agents`.
- **AC-28** КОЛИ a skill's attachments are saved, the server повинна (shall)
  leave `skills.version` and `skill_versions` unchanged.
- **AC-29** ЯКЩО an attached path is not in the current document list, ТОДІ the
  Context tab повинна (shall) show it as a row with a "missing" badge that can
  only be detached.
- **AC-30** ЯКЩО any attachment of the repo is missing, ТОДІ the Project
  Context page повинна (shall) show a "N missing attachments" notice that lists
  the paths and their owners (agent or skill).
- **AC-31** ДЕ the agent's strategy is `map-reduce`, the Agent Context tab
  повинна (shall) warn that the block is sent with every per-file call.
- **AC-32** КОЛИ the server saves an attachment list, it повинна (shall) reject
  with 422 any path that is absolute, contains `..` or a NUL byte, does not end
  in `.md` or `.mdx`, or is longer than 512 characters.
- **AC-33** The server повинна (shall) also reject with 422 a list of more than
  50 paths.
- **AC-34** The server повинна (shall) reject with 404 a save for an agent,
  skill or repo outside the request's workspace.

Run time

- **AC-35** КОЛИ an agent run starts on a PR, the run executor повинна (shall)
  build the agent's document list for the PR's repo:
  - first the agent's own attachments, in their order;
  - then the attachments of each linked, enabled skill, in skill link order and
    in each skill's own order;
  - a path that occurs more than once is kept only at its first position.
- **AC-36** КОЛИ the document list is built, the run executor повинна (shall)
  read each document from the clone working tree with `readContainedFile`.
- **AC-37** The run executor повинна (shall) pass each document read to
  `reviewPullRequest` as one `specs` entry whose text starts with the line
  `path: <repo-relative path>`, so `assemblePrompt` wraps it with
  `wrapUntrusted('spec-<i>', …)` under `## Project context`.
- **AC-38** ЯКЩО an attached document cannot be read (missing, renamed, too
  large, outside the clone), ТОДІ the run executor повинна (shall) skip it,
  record its path in the trace's `specs_missing`, and continue the run.
- **AC-39** ЯКЩО a document is longer than 20,000 tokens, ТОДІ the run executor
  повинна (shall) truncate it to 20,000 tokens and append the line
  `[truncated by DevDigest]`.
- **AC-40** ЯКЩО adding a document would bring the block over 50,000 tokens,
  ТОДІ the run executor повинна (shall) skip that document and every document
  after it.
- **AC-41** For every document truncated or skipped under AC-39 or AC-40, the
  run executor повинна (shall) write a run-log line that names the path and the
  reason.
- **AC-42** ЯКЩО the agent has no attached or inherited documents for the repo,
  or the repo has no clone, ТОДІ the run executor повинна (shall) omit `specs`,
  so the prompt is identical to today's.
- **AC-43** КОЛИ a run finishes (done, failed or cancelled after context
  resolution), the trace повинна (shall) store:
  - `specs_read`: the paths sent, in order;
  - `specs_missing`: the skipped paths;
  - `prompt_assembly.specs_tokens`: the token count of the block, or null when
    there is no block.

Run trace drawer

- **AC-44** ДЕ `prompt_assembly.specs` is present, the drawer's Prompt assembly
  section повинна (shall) show a block labelled "Project context — attached
  specs (untrusted)" with "≈ N tokens". When expanded, the block shows the full
  text sent.
- **AC-45** The Configuration panel повинна (shall) list the `specs_read` paths
  under "Specs read".
- **AC-46** ДЕ `specs_missing` is non-empty, the Configuration panel повинна
  (shall) list those paths under "Specs missing".
- **AC-47** ЯКЩО a stored trace predates this feature (no `specs_missing`, no
  `specs_tokens`), ТОДІ the drawer повинна (shall) render it as today, without
  errors.

## Edge cases

- **Seed repo `acme/payments-api` has `clone_path = null`.** The page and the
  tabs show the "not cloned" empty state (AC-11). Runs omit the block (AC-42).
- **The repo is resynced and a file is deleted or renamed.** The attachment
  stays and is flagged as missing in the tab and on the page (AC-29, AC-30). The
  run skips it and records it (AC-38). Nothing is renamed automatically.
- **A PR modifies an attached document.** Documents are read from the working
  tree, which is the default branch as of the last sync, not the PR head. The
  PR cannot change its own review context.
- **The same document is attached to the agent and to one of its skills.** It is
  sent once, at the agent's position (AC-35).
- **A skill is globally disabled or unlinked.** Its documents are not inherited.
  They come back when the skill is re-enabled, because the attachments are kept.
- **An agent is attached to documents in repo A and reviews a PR in repo B.**
  Only repo B's attachments apply (attachments are scoped by `repo_id`).
- **An agent, skill or repo is deleted.** Its attachments are deleted by FK
  cascade.
- **Very long paths or file names.** They are truncated with an ellipsis in rows
  and in the tree, and the full path is shown in a tooltip. Paths are rendered as
  text, never as HTML.
- **A file name contains `"`, `<`, or `</untrusted>`.** The path is never put
  into the `wrapUntrusted` label (it stays `spec-<i>`). It goes only into the
  wrapped content, where `wrapUntrusted` already neutralises `</untrusted>`.
- **Binary or non-UTF-8 content in a `.md` file.** It is read as UTF-8 (with
  replacement characters) and shown as is. No crash.
- **The user clicks a checkbox twice quickly.** The controls are disabled while
  the save is in flight (AC-20), so there are no out-of-order writes.
- **The user navigates away mid-save.** The save still completes. The query is
  invalidated on success, so the tab shows the saved state on return.
- **Map-reduce agent.** The block is repeated per file call and the cost
  multiplies. A warning is shown (AC-31).
- **Two tabs edit the same agent's attachments.** Last write wins (the whole
  list is replaced). This is acceptable for a local, single-user app.
- **Traces stored before the feature existed.** They still parse (AC-47).

## Non-functional requirements

- **List performance.** `GET /repos/:id/context` повинна respond within 3 s for
  2,000 files totalling 20 MB on a local disk. Tokens are counted on request,
  with no cache. A slower result is a plan-level concern, not a reason to add an
  index table.
- **Run time.** Reading the attached documents takes at most 50 reads of up to
  2 MB each. It does not use the enrichment time budget and runs before the
  model call.
- **Budgets.** At most 20,000 tokens per document, 50,000 per run, 50
  attachments per agent or skill per repo, and 2,000 listed files.
- **Accessibility.** Rows can be reordered with ↑/↓ on a focusable handle (the
  same as the Skills tab). Checkboxes have accessible labels with the path.
- **i18n.** All strings go through `next-intl` in `messages/en/context.json`
  (page) and the `agents`, `skills` and `runs` namespaces. The unused Edit/Save
  strings in `context.json` are not used.
- **Compatibility.**
  - The new trace fields are optional (nullish) in both contract copies.
  - Agents without attachments produce exactly today's prompt.
  - No change to `reviewer-core`, the grounding gate, the computed score or
    `INJECTION_GUARD`.
- **Security.** The loopback-only API, the host/origin guard and CORS are
  unchanged. Every clone read goes through `readContainedFile`.

### Взаємодія модулів

- **DB (`server/src/db/schema/`).** Two new tables in `agents.ts` / `skills.ts`
  or a new `context-docs.ts`:
  - `agent_context_docs(agent_id → agents cascade, repo_id → repos cascade,
    path text, position int)`, primary key `(agent_id, repo_id, path)`;
  - `skill_context_docs(skill_id → skills cascade, repo_id → repos cascade,
    path text, position int)`, primary key `(skill_id, repo_id, path)`.
  Then `pnpm db:generate` and `pnpm db:migrate`. No existing table fits.
  `code_chunks` is for embeddings and is not used.
- **Server module `modules/context`** (routes → service → repository, wired the
  onion way like `modules/conventions`). Proposed routes; the plan fixes the
  final names:
  - `GET /repos/:id/context`: document list, `truncated` flag, missing
    attachments;
  - `GET /repos/:id/context/file?path=`: content of one document;
  - `GET` / `PUT /agents/:id/context?repo_id=`: own attachments, plus inherited
    ones on GET;
  - `GET` / `PUT /skills/:id/context?repo_id=`.
  Every handler calls `getContext` and scopes by `workspaceId`.
- **`modules/reviews/run-executor.ts`.** It resolves the document list
  (AC-35), reads the files, passes `specs`, and fills `specs_read`,
  `specs_missing` and `specs_tokens` on the success and failure paths. It reads
  the attachments through a container-exposed repository, not by importing
  another module's folder.
- **Contracts, both copies of `@devdigest/shared`** (`server/src/vendor/shared`
  canonical, `client/src/vendor/shared` by hand):
  - `SpecFile` in `contracts/platform.ts` is reused and extended with `tokens`,
    `category` and `used_by_agents` (+ agent names);
  - new `ContextDocList`, `ContextAttachment` and `ContextAttachmentsInput`;
  - `RunTrace.specs_missing` (optional `string[]`) and
    `PromptAssembly.specs_tokens` (optional int) in `contracts/trace.ts`.
- **reviewer-core.** No change. It uses the existing `specs` slot,
  `wrapUntrusted` and the `## Project context` heading.
- **Client.**
  - New page `src/app/repos/[repoId]/context/` (the `/context` matcher and the
    `shell.json` label exist; a nav entry is added to `vendor/ui/nav.ts`).
  - Agent editor `ContextTab`, following the `SkillsTab` pattern, plus a `TABS`
    entry.
  - Skill editor `ContextTab` in `EDITOR_TABS` (saved-only).
  - Hooks in `src/lib/hooks/context.ts`, replacing the unused
    `useContextFiles` / `useReindexContext` in `core.ts`.
  - `TraceBody` label, tokens and "Specs missing" row.
- **MCP.** No change.
- **Order of change:**
  1. schema + migration;
  2. contracts in the server copy;
  3. server module + routes, and run-executor;
  4. contracts in the client copy;
  5. client page, tabs and trace drawer.

## Inputs and provenance

| Input | Source | Deterministic |
|---|---|---|
| Document paths and list | filesystem: repo clone working tree (default branch at last sync) | yes, for a given clone state |
| Document content | filesystem via `readContainedFile` | yes, for a given clone state |
| Token estimates | `container.tokenizer` (tiktoken) over the content | yes |
| Category | derived from the path (AC-3) | yes |
| Attachments and their order | DB: `agent_context_docs`, `skill_context_docs` (user input) | yes |
| Agent ↔ skill links, skill `enabled` | DB: `agent_skills`, `skills` | yes |
| Active repo | client: sidebar repo selection | yes |
| "Used by N agents" | DB: computed from attachments and skill links | yes |
| Model output for the run | LLM | no (unchanged; still passes the grounding gate) |

## Untrusted inputs

- **Document content** (repo files) is untrusted. It reaches the prompt only
  through the existing `specs` slot, where `assemblePrompt` wraps each entry
  with `wrapUntrusted()`. `INJECTION_GUARD` covers it. No keyword filtering.
- **Document paths and file names** (repo-controlled) are untrusted:
  - they never go into the `wrapUntrusted` label attribute, only into the
    wrapped content (AC-37);
  - they are validated on save (AC-32);
  - they are rendered as React text in the UI.
- **Rendering.** Markdown is rendered with raw HTML disabled, and external
  images are not loaded (AC-7). This blocks script injection and tracking
  pixels from repo content.
- **Filesystem access.** Clone reads use `readContainedFile`: the path must stay
  inside the clone after symlinks, must be a regular file, and is capped at
  2 MB.
- **Size.** Per-document and per-run token caps (AC-39, AC-40) stop a huge file
  from blowing up the prompt.
- **Model output** is unchanged: findings still pass `groundFindings()`, and the
  score is computed from surviving findings. Documents cannot add citable lines,
  because grounding is against the diff only.

## Open questions

None. The three earlier questions (configurable budgets, excluding one
inherited document, a trace field for skipped documents) were resolved as the
simplest option and moved to Non-goals.

