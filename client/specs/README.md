# client: specs

Feature specs that change this package. A spec that only touches the client
lives here; a spec that spans packages lives in [`../../specs/`](../../specs/)
and is linked below. Write the spec before the code, keep `spec.md` (what and why)
and `plan.md` (steps) side by side, and mark the status at the top.

| Feature | Scope | Spec | Client surface |
|---|---|---|---|
| Severity counters | client only | [`severity-counters/spec.md`](./severity-counters/spec.md) | `FindingsPanel`, `SeverityCounters` |
| PR findings column | server + client | [`specs/pr-findings-column/spec.md`](../../specs/pr-findings-column/spec.md) | `FindingsCell`, `PRRow`, `pulls/constants.ts` |
| Run cost badge | server + client | [`specs/run-cost-badge/spec.md`](../../specs/run-cost-badge/spec.md) | `RunCostBadge`, trace drawer stats |
| PR self review (skill + hooks) | tooling, all packages | [`specs/pr-self-review/spec.md`](../../specs/pr-self-review/spec.md) (draft) | UI reviewers in `routing.json`, preflight `typecheck` |
| Skills | server + client + engine | [`specs/skills/spec.md`](../../specs/skills/spec.md) | `/skills` page, Agent editor `SkillsTab`, `AgentCard` skill count, trace skills tokens |
| Skill versions | server + client | [`specs/skill-versions/spec.md`](../../specs/skill-versions/spec.md) | Skill editor **Versions** tab (history, line diff, restore), Config tab change note |
| Conventions Extractor | server + client | [`specs/conventions-extractor/spec.md`](../../specs/conventions-extractor/spec.md) | `/repos/:repoId/conventions` (`ConventionsWorkspace`, `ConventionCard`, `CreateSkillModal`), nav item, `lib/hooks/conventions.ts` |
| Blast Radius | server + client + mcp | [`specs/blast-radius/spec.md`](../../specs/blast-radius/spec.md) | Overview tab `BlastRadius` block, `lib/hooks/blast.ts`, `messages/en/blast.json` |
| Specreator (agent + hook) | tooling, all packages | [`specs/specreator/spec.md`](../../specs/specreator/spec.md) (draft) | none: writes specs in this folder and link rows in this README |
| Project Context | server + client + engine (contracts) | [`specs/project-context/spec.md`](../../specs/project-context/spec.md) (approved) | `/repos/:repoId/context` page (tree + Markdown preview), Agent and Skill editor **Context** tabs, `lib/hooks/context.ts`, trace drawer project-context block + "Specs missing" |
| Workflow retro (skill) | tooling, all packages | [`specs/workflow-retro/spec.md`](../../specs/workflow-retro/spec.md) (approved) | none: reads Claude Code transcripts, writes `docs/workflow-retros/` |
| PR Brief | server + client | [`specs/pr-brief/spec.md`](../../specs/pr-brief/spec.md) (draft) | Overview tab `PrBrief` block (banner, Intent, Risk areas, Review focus), `lib/hooks/brief.ts`, Files changed open-file/line via `?file=&line=`, `messages/en/brief.json` |
| Intent Layer | server + client + engine | [`specs/intent-layer/spec.md`](../../specs/intent-layer/spec.md) (approved) | Overview `IntentCard` in the left grid card (independent of PR Brief: confidence, Stale, Re-derive, sources), `lib/hooks/intent.ts`, "Outside PR scope" finding badge, `messages/en/intent.json`, `review_intent` default in `lib/feature-models.ts` |
