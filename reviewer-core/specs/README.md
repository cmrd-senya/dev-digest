# reviewer-core: specs

Feature specs that change the review engine. A spec that only touches the engine
lives here; a spec that spans packages lives in [`../../specs/`](../../specs/)
and is linked below. Write the spec before the code, keep `spec.md` (what and why)
and `plan.md` (steps) side by side, and mark the status at the top.

| Feature | Scope | Spec | Engine surface |
|---|---|---|---|
| Run cost badge | server + client (engine read-only) | [`specs/run-cost-badge/spec.md`](../../specs/run-cost-badge/spec.md) | relies on `reviewPullRequest` already returning `tokensIn` / `tokensOut` / `costUsd`; no engine change |
| Skills | server + client + engine | [`specs/skills/spec.md`](../../specs/skills/spec.md) | `assemblePrompt` puts skills in the system message before `INJECTION_GUARD`; grounding/score/`wrapUntrusted` unchanged |
| Specreator (agent + hook) | tooling, all packages | [`specs/specreator/spec.md`](../../specs/specreator/spec.md) (draft) | none: writes specs in this folder and link rows in this README |
| Project Context | server + client + engine (contracts) | [`specs/project-context/spec.md`](../../specs/project-context/spec.md) (approved) | no engine change: uses the existing `specs` slot (`wrapUntrusted('spec-<i>')` under `## Project context`); grounding/score unchanged |
| Workflow retro (skill) | tooling, all packages | [`specs/workflow-retro/spec.md`](../../specs/workflow-retro/spec.md) (approved) | none: reads Claude Code transcripts, writes `docs/workflow-retros/` |
| LLM call deadlines | server + engine | [`specs/llm-call-deadlines/spec.md`](../../specs/llm-call-deadlines/spec.md) (draft) | `OpenRouterProvider` streams with an idle timeout (60 s, 120 s to first token) and a 900 s per-attempt cap, honours `req.timeoutMs` / `req.signal`, `fetch` option; `reviewPullRequest` forwards `timeoutMs` / `signal` / `maxTokens` (`DEFAULT_REVIEW_MAX_TOKENS`); grounding/score/`wrapUntrusted`/purity unchanged |
| Intent Layer | server + client + engine | [`specs/intent-layer/spec.md`](../../specs/intent-layer/spec.md) (approved) | `PromptParts.intent` / `ReviewInput.intent` → `## PR intent (derived)` via `wrapUntrusted('intent')` (omitted when absent), `Finding.scope`, pure `applyScopeFilter` after `groundFindings` (security never dropped, one CRITICAL out-of-scope signal, no filtering at `low`); score from surviving findings |

No engine-only spec yet. Any spec here must state how it keeps the invariants in
[`../docs/README.md`](../docs/README.md#invariants-do-not-break) (grounding gate,
computed score, `wrapUntrusted`, purity).
