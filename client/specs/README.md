# client: specs

Feature specs that change this package. A spec that only touches the client
lives here; a spec that spans packages lives in [`../../docs/features/`](../../docs/features/)
and is linked below. Write the spec before the code, keep `spec.md` (what and why)
and `plan.md` (steps) side by side, and mark the status at the top.

| Feature | Scope | Spec | Client surface |
|---|---|---|---|
| Severity counters | client only | [`severity-counters/spec.md`](./severity-counters/spec.md) | `FindingsPanel`, `SeverityCounters` |
| PR findings column | server + client | [`docs/features/pr-findings-column/spec.md`](../../docs/features/pr-findings-column/spec.md) | `FindingsCell`, `PRRow`, `pulls/constants.ts` |
| Run cost badge | server + client | [`docs/features/run-cost-badge/spec.md`](../../docs/features/run-cost-badge/spec.md) | `RunCostBadge`, trace drawer stats |
| PR self review (skill + hooks) | tooling, all packages | [`docs/features/pr-self-review/spec.md`](../../docs/features/pr-self-review/spec.md) (draft) | UI reviewers in `routing.json`, preflight `typecheck` |
| Skills | server + client + engine | [`docs/features/skills/spec.md`](../../docs/features/skills/spec.md) | `/skills` page, Agent editor `SkillsTab`, `AgentCard` skill count, trace skills tokens |
| Skill versions | server + client | [`docs/features/skill-versions/spec.md`](../../docs/features/skill-versions/spec.md) | Skill editor **Versions** tab (history, line diff, restore), Config tab change note |
| Conventions Extractor | server + client | [`docs/features/conventions-extractor/spec.md`](../../docs/features/conventions-extractor/spec.md) | `/repos/:repoId/conventions` (`ConventionsWorkspace`, `ConventionCard`, `CreateSkillModal`), nav item, `lib/hooks/conventions.ts` |
| Blast Radius | server + client + mcp | [`docs/features/blast-radius/spec.md`](../../docs/features/blast-radius/spec.md) | Overview tab `BlastRadius` block, `lib/hooks/blast.ts`, `messages/en/blast.json` |
