# server: specs

Feature specs that change this package. A spec that only touches the server lives
here; a spec that spans packages lives in [`../../specs/`](../../specs/)
and is linked below. Write the spec before the code, keep `spec.md` (what and why)
and `plan.md` (steps) side by side, and mark the status at the top.

| Feature | Scope | Spec | Server surface |
|---|---|---|---|
| PR findings column | server + client | [`specs/pr-findings-column/spec.md`](../../specs/pr-findings-column/spec.md) | `modules/pulls/findings.ts`, `GET /repos/:id/pulls`, `PrMeta.findings` |
| Onion Architecture (skill + depcruise rules) | server | [`onion-architecture/spec.md`](./onion-architecture/spec.md) (draft) | `.dependency-cruiser.cjs`, `arch:check`, `modules/settings` pilot |
| Run cost badge | server + client | [`specs/run-cost-badge/spec.md`](../../specs/run-cost-badge/spec.md) | `agent_runs.cost_usd`, run-executor, reviews/pulls/trace reads |
| PR self review (skill + hooks) | tooling, all packages | [`specs/pr-self-review/spec.md`](../../specs/pr-self-review/spec.md) (draft) | backend reviewers in `routing.json`, preflight `typecheck`/`arch:check` |
| Skills | server + client + engine | [`specs/skills/spec.md`](../../specs/skills/spec.md) | `modules/skills`, `GET/POST/PUT/DELETE /skills`, `/skills/import/preview`, run-executor skill resolution, seed |
| Skill versions | server + client | [`specs/skill-versions/spec.md`](../../specs/skill-versions/spec.md) | `GET /skills/:id/versions`, `POST /skills/:id/versions/:version/restore`, `PUT /skills/:id` `version_note`, `skill_versions.note`/`restored_from` (migration 0012) |
| Conventions Extractor | server + client | [`specs/conventions-extractor/spec.md`](../../specs/conventions-extractor/spec.md) | `modules/conventions`, `GET /repos/:id/conventions`, `POST …/extract`, `PATCH /conventions/:id`, `conventions` columns (migration 0011), `SkillInput.source += extracted` |
| devdigest-mcp | server + mcp | [`specs/devdigest-mcp/spec.md`](../../specs/devdigest-mcp/spec.md) | `GET /runs/:id`, `RunDetail` contract (canonical copy only) |
| Blast Radius | server + client + mcp | [`specs/blast-radius/spec.md`](../../specs/blast-radius/spec.md) | `modules/blast`, `GET /pulls/:id/blast`, `BlastRadiusReport` contract, repo-intel facade cap/reasons |
| Specreator (agent + hook) | tooling, all packages | [`specs/specreator/spec.md`](../../specs/specreator/spec.md) (draft) | none: writes specs in this folder and link rows in this README |
| Project Context | server + client + engine (contracts) | [`specs/project-context/spec.md`](../../specs/project-context/spec.md) (approved) | new `modules/context` (`GET /repos/:id/context`, `…/context/file`, `GET/PUT /agents/:id/context`, `GET/PUT /skills/:id/context`), `agent_context_docs` / `skill_context_docs` tables, run-executor `specs` + `specs_read` / `specs_missing` / `specs_tokens` |
| Workflow retro (skill) | tooling, all packages | [`specs/workflow-retro/spec.md`](../../specs/workflow-retro/spec.md) (approved) | none: reads Claude Code transcripts, writes `docs/workflow-retros/` |
| PR Brief | server + client | [`specs/pr-brief/spec.md`](../../specs/pr-brief/spec.md) (draft) | new `modules/brief` (`GET`/`POST /pulls/:id/brief`), `pr_brief` cache, `PrBriefRecord` / `PrBriefResponse` / `ReviewFocusItem` contracts, one `risk_brief` model call with an 8 000-token input budget and path grounding |
| LLM call deadlines | server + engine | [`specs/llm-call-deadlines/spec.md`](../../specs/llm-call-deadlines/spec.md) (draft) | `adapters/llm/openai.ts` / `anthropic.ts` (abort signal per attempt, one retry layer), run-executor agent model deadline + cancel abort, `completeAgentRun` status guard, brief `signal`, `MockLLMProvider` hang option, `signal` on `CompletionRequest` / `StructuredRequest` (canonical copy only) |
| Intent Layer | server + client + engine | [`specs/intent-layer/spec.md`](../../specs/intent-layer/spec.md) (approved) | new `modules/intent` (`GET`/`POST /pulls/:id/intent`, single-flight `container.intent`), `pr_intent` columns + `findings.scope` (migration), one `review_intent` call (default `openrouter/deepseek/deepseek-v4-flash`, 6 000-token budget, hunk headers only), run-executor intent step before agents, `PrIntentRecord` / `PrIntentResponse` / `IntentSource` contracts |
