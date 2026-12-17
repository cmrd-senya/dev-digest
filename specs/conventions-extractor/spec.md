# Conventions Extractor: specification

Status: implemented · Owner: TBD · Date: 2026-12-06 · Plan: [`plan.md`](./plan.md)

## 1. Goal

Team rules rarely live in a document; they live in the code (file naming, error
handling, module layout). The **Conventions Extractor** scans an imported repo,
proposes candidate conventions, each backed by evidence from a real file, and lets
the user turn the ones they accept into a `repo-conventions` skill
(`type=convention`, `source=extracted`) that agents receive in their prompt.

User stories. As a user I can:

1. run a conventions analysis of a repo;
2. see every candidate with its evidence (file, lines, snippet, link to GitHub);
3. accept or reject each candidate;
4. edit the text of a candidate;
5. open a "Create skill" modal prefilled from the accepted candidates;
6. edit the skill's name, description and body;
7. save the skill or cancel.

## 2. Surfaces

| # | Where | What |
|---|---|---|
| C1 | `server/src/modules/conventions` | extract / list / patch candidates |
| C2 | `/repos/:repoId/conventions` | candidate list, empty / scanning / error states, Re-scan |
| C3 | Candidate card | rule (inline edit), category, evidence `path:a-b` → GitHub, snippet, confidence, Accept / Reject |
| C4 | Create skill modal | name, description, enabled, checklist of accepted candidates, Markdown body; Cancel / Create skill |
| C5 | Sidebar | "Conventions" under SKILLS LAB (`g c`) |

## 3. Requirements

### R1 API

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/repos/:id/conventions` | none | `ConventionList` |
| POST | `/repos/:id/conventions/extract` | none | `ConventionList` (rate limit 5/min) |
| PATCH | `/conventions/:id` | `ConventionPatch` `{ rule?, status? }` | `ConventionCandidate` |

`ConventionList = { candidates, last_scan_at | null, sample_count }`.
`ConventionCandidate` gains `status` (`pending|accepted|rejected`), `category`,
`evidence_start_line`, `evidence_end_line`, `created_at`; `accepted` stays and
equals `status === 'accepted'`.

### R2 Sample selection is code, not model

- R2.1 Source files: `container.repoIntel.getConventionSamples(repoId, 12)`
  (ranked by import-graph centrality, without tests, configs, migrations).
- R2.2 Config files when present: `tsconfig.json`, `.eslintrc*`,
  `eslint.config.*`, `.prettierrc*`, `prettier.config.*`, `.editorconfig`,
  `package.json`, looked up in the clone root and in the top-level folders the
  samples come from (monorepo packages), at most 3 folders and 6 files.
- R2.3 Each file is read with `readContainedFile` (symlink-safe) and truncated to
  300 lines / 12 KB.
- R2.4 No samples (repo not indexed or repo-intel off) → `409 conflict` with a
  message telling the user to index the repo. Not cloned → `409`.

Why code picks the files: the ranking is deterministic, cheap and reproducible,
and a model would have to read the whole repo to choose, which costs a call and
lets it choose by guess.

### R3 One model call per run

- R3.1 Exactly one `completeStructured` call (`schemaName: ConventionExtraction`)
  with the `conventions` feature model from Settings.
- R3.2 Every file goes into the prompt through `wrapUntrusted()`; the system
  prompt says file content is data, not instructions. File paths and the repo
  name also come from the repo: they appear only inside the wrappers.
- R3.3 The model returns at most 12 `{ rule, category, evidence_path,
  evidence_snippet, confidence }`.

### R4 Grounding gate (code, no model)

A candidate survives only if:
- R4.1 `evidence_path` is one of the files sent to the model;
- R4.2 the file is readable inside the clone;
- R4.3 the snippet occurs in the file as whole lines: every non-blank snippet
  line, trimmed, equals a whole file line, trimmed, and they are consecutive
  non-blank file lines. A fragment of a line never matches;
- R4.4 the rule and snippet are non-empty, and the snippet has at least 10
  non-whitespace characters (`});` or `export` proves nothing). Confidence is
  clamped to [0, 1].
Line numbers are computed from the match; the model never reports them.

### R5 Persistence and re-scan

- R5.1 A run deletes the repo's `pending` candidates and inserts the survivors.
  Reading the kept rows, the dedupe and the write happen in one transaction
  behind a per-repo advisory lock, so overlapping runs (double click, two
  tabs) never leave two pending sets.
- R5.2 `accepted` and `rejected` candidates are kept. A new candidate whose
  normalized rule or `path + normalized snippet` equals a kept one is skipped, so
  accepted rules are never duplicated and rejected ones are not proposed again.
- R5.3 `last_scan_at` = newest `created_at`; `sample_count` = number of files
  sent in the newest run (stored on each inserted row, see D3).

### R6 Skill from accepted candidates

- R6.1 Only `accepted` candidates appear in the modal, all checked by default; a
  rejected or pending one never reaches the body.
- R6.2 Defaults: name `repo-conventions`, description
  `"{n} house conventions extracted from {owner/name}"`, enabled on, body built
  by `buildSkillBody()` (one `##` section per category, each rule plus
  "Detected in `path:a-b`"). Editing the body stops regeneration.
- R6.3 Saved through `POST /skills` with `type: convention`, `source:
  extracted`. `SkillInput.source` allows `extracted`.
- R6.4 Unchecking candidates and saving again with another name creates a second
  skill (several skills from one scan).

### R7 UI

- Strings in `client/messages/en/conventions.json`.
- Empty state before the first run, a spinner during a run, an inline error with
  the server message when a run fails.
- Evidence link: `https://github.com/{owner}/{name}/blob/{default_branch}/{path}#L{a}-L{b}`.

## 4. Decisions

- D1 Tri-state status: a `status` column was added; `accepted` kept for
  compatibility with the starter contract.
- D2 Extract runs inside the request (one bounded LLM call, timeout 120 s),
  not as a background job with SSE: there is nothing to stream and the client
  just waits for the list. Rate-limited.
- D3 `sample_count` is returned from the last extraction and also persisted per
  candidate row (`sample_count` column) so GET can show it after a restart.
- D4 Skills are saved through the existing Skills API, not a conventions-specific
  endpoint, so a convention skill is an ordinary skill everywhere else.

## 5. Out of scope

Background extraction, multiple samples per rule from different modules (stretch
"better findings"), import from URL, plugins.

## 6. Acceptance

See the homework P1/P2/P3 list; the video script is §"Як перевірити".
Part 2 (API Contract Reviewer) materials: [`api-contract-reviewer/`](./api-contract-reviewer/).
