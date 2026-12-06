# Skills: specification

Status: implemented · Owner: TBD · Date: 2026-12-06

## 1. Goal

A **skill** is a reusable block of review instructions (Markdown) that the user
links to any number of agents. Linked, enabled skills are appended to the agent's
prompt in a fixed order. Skills are **text only**: nothing in a skill is executed,
and an imported archive contributes only its Markdown core.

What ships:

| # | Surface | What |
|---|---|---|
| S1 | `server/src/modules/skills` | CRUD over `skills` (+ `skill_versions`), import preview, linked-agent counts |
| S2 | `/skills`, `/skills/:id` | Skill list on the left (name, enabled toggle, description, type, source, linked agent count), editor on the right; "Add Skill" menu: Create / Import (design "Skill Editor · Config") |
| S3 | Skill editor | Tabs **Config** (name, directive description, type, Markdown body with line numbers and a token estimate) and **Preview** (the skill rendered as the agent receives it). `/skills/new` creates. |
| S4 | Import | Upload `.md` or `.zip` → server extracts the skill core → preview → save only on confirm |
| S5 | Agent editor → **Skills** tab | All workspace skills; checkbox = linked; drag to reorder linked skills |
| S6 | Agent card | "N skills" badge, counted from `agent_skills` |
| S7 | Review run | Enabled linked skills are rendered into the system message; the trace shows the skills block and its token count |
| S8 | Seed | Test Quality Reviewer agent + 3 linked skills (the 4th is imported by hand from `docs/features/skills/examples/flaky-tests.md`) |

Out of scope: the editor tabs Context (project docs per skill), Evals, Stats and Versions shown in the
design, import from URL, community catalog, convention extraction
(`source` values `imported_url`, `community`, `extracted` stay reserved), evals
per skill. The Versions tab is specified in
[`../skill-versions/spec.md`](../skill-versions/spec.md).

## 2. Definitions

- **Skill** = `{ name, description, type, body, enabled, source, version }`.
  - `type` ∈ `rubric | convention | security | custom` (existing enum).
  - `description` is the skill's interface: one directive sentence that says what
    the reviewer must do ("Flag every new branch that has no test exercising it").
    The editor states this under the field.
  - `source` ∈ `manual` (created in the UI or seeded) or `imported_file` (new).
- **Link** = a row of `agent_skills (agent_id, skill_id, order)`. Linked ⇔ the row
  exists. There is no per-link enabled flag (decision D1).
- **Effective skills of an agent** = its links ordered by `order` ascending,
  filtered to `skills.enabled = true`.
- **Counts** are never stored: `linked_agents` of a skill and `skill_count` of an
  agent are `COUNT(*)` over `agent_skills`, one grouped query per list.

## 3. Requirements

### R1 Storage and API (server)

The tables `skills`, `skill_versions`, `agent_skills` already exist.

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/skills` | — | `SkillListItem[]` (Skill + `linked_agents`) |
| GET | `/skills/:id` | — | `SkillListItem` |
| POST | `/skills` | `SkillInput` | `SkillListItem`, 201 |
| PUT | `/skills/:id` | partial `SkillInput` + `enabled` | `SkillListItem` |
| DELETE | `/skills/:id` | — | `{ ok: true }` (links cascade) |
| POST | `/skills/import/preview` | `{ filename, content_base64 }` | `SkillImportPreview` (nothing persisted) |

- R1.1 Every query is scoped by `workspaceId`.
- R1.2 Limits: name 1–80 chars, description 1–500, body 1–20 000.
- R1.3 Changing `body` bumps `version` and writes a `skill_versions` row; create
  writes version 1. Changing only name/description/type/enabled does not bump.
- R1.4 `POST /agents/:id/skills` rejects skill ids not in the workspace (404).
- R1.5 `GET /agents` and `GET /agents/:id` return `skill_count`.

### R2 Import

- R2.1 Accepted: `.md` / `.markdown` (UTF-8 text) and `.zip`. Upload size ≤ 1 MiB.
- R2.2 From a zip, the core is `SKILL.md` (case-insensitive, shallowest path); if
  there is none and the archive has exactly one `.md`, that file. Otherwise the
  preview fails with a 422 that says what was expected.
- R2.3 Every other archive entry is **listed, never read or run**: the preview
  returns them in `ignored_files`. Uncompressed size of the core is capped at
  200 KB (zip-bomb guard); entries with `..` or absolute paths are rejected.
- R2.4 The core may start with YAML frontmatter. `name`, `description` and `type`
  are read from it; other keys (e.g. `allowed-tools`) are ignored and reported in
  `warnings`. Missing name → first `# heading` → file name. Missing description →
  first paragraph. Missing or unknown type → `custom`.
- R2.5 The preview is shown in the import modal: the skill rendered as the agent
  receives it, the core file, the ignored files, notes, and a trust notice (an
  imported skill is someone else's instructions inside the agent's prompt).
  Nothing is saved until the user presses Save; it is then saved with
  `source = imported_file` and opens in the editor, which repeats the notice.

### R3 Prompt assembly (reviewer-core + run-executor)

- R3.1 `run-executor` loads the agent's effective skills and passes them to
  `reviewPullRequest({ skills })` as rendered strings, one per skill:
  `### <name>\n<description>\n\n<body>`.
- R3.2 `assemblePrompt` places the skills block in the **system** message, after
  the agent's system prompt and before `INJECTION_GUARD`, under
  `# Skills (apply in this order)` (decision D2). The injection guard stays last.
- R3.3 No effective skills ⇒ the system message is byte-identical to today's and
  `prompt_assembly.skills` is `null`.
- R3.4 The run trace stores `prompt_assembly.skills_tokens` (tokenizer count of
  the skills block, `null` when absent); the trace drawer shows it next to the
  Skills block label. The run log gets one line:
  `Skills: <n> linked, <m> enabled (<names>)`.
- R3.5 Grounding, score computation and `wrapUntrusted` of PR content are
  unchanged.

### R4 UI

- R4.1 Nav: "Skills" item (`/skills`, shortcut `g s`) under Skills Lab.
- R4.2 `/skills`: search, skill list, toggle on a card (does not open it); a card
  click opens `/skills/:id?tab=config|preview`.
- R4.3 Config tab: fields of R1.2 with counters; description hint "Write it as
  an instruction: what the reviewer must do."; Save disabled until valid and
  changed; Save sends only changed fields; Delete asks for confirmation.
- R4.4 Agent → Skills tab matches the design: header "Skills · N of M enabled",
  filter, order hint, rows with drag handle, checkbox, mono name, type badge.
  Linked skills come first in link order; unlinked follow by name. A globally
  disabled skill shows a "disabled" badge (it is linked but not sent).
  Drag reorders linked rows only. Every change saves immediately.
- R4.5 `AgentCard` shows `skill_count` on the list and editor pages.

### R5 Seed

Idempotent by name: agent **Test Quality Reviewer** (prompt in
`docs/agent-prompts/test-quality-reviewer.md`) and skills `uncovered-branches`,
`edge-cases`, `over-mocking`, linked in that order. `flaky-tests` is shipped as an
importable file, not seeded.

## 4. Decisions

- **D1 Checkbox = link.** Agreed with the product owner 2026-12-06. Unchecking a
  skill unlinks it; the global `skills.enabled` turns a skill off for every agent.
  No migration.
- **D2 Skills go into the system message.** A skill is configuration the user
  accepted, i.e. instructions; the user message is where untrusted data lives.
  This matches the design copy ("Skills are appended below it"). Consequence:
  an imported skill has the authority of the system prompt, which is why import
  requires a preview and an explicit save.
- **D3 Import is parsed on the server** (`fflate` for zip, `yaml` for
  frontmatter), so the size and path guards are enforced in one place, and the
  client never needs an archive library.
- **D4 Body as JSON base64**, not multipart: no new Fastify plugin, the route sets
  its own `bodyLimit`.
- **D5 Client mirrors skill constants.** The web app imports only types from
  `@devdigest/shared` (webpack does not resolve its `.js` specifiers), so
  `client/src/lib/skills.ts` mirrors `SKILL_LIMITS` and the type list; a test
  compares them with the contract.

## 5. Verification

- Unit: frontmatter/zip extraction, skill rendering, `assemblePrompt` with and
  without skills, Skills tab ordering helpers.
- Integration (`*.it.test.ts`): CRUD + versioning, counts, cross-workspace link
  rejection, run trace contains the skills block only for enabled skills.
- Manual (lab): control experiment on a happy-path-only test PR, without and with
  Test Quality Reviewer skills; trace → Prompt assembly → Skills block + tokens.
