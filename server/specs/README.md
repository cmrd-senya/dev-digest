# server: specs

Feature specs that change this package. A spec that only touches the server lives
here; a spec that spans packages lives in [`../../docs/features/`](../../docs/features/)
and is linked below. Write the spec before the code, keep `spec.md` (what and why)
and `plan.md` (steps) side by side, and mark the status at the top.

| Feature | Scope | Spec | Server surface |
|---|---|---|---|
| PR findings column | server + client | [`docs/features/pr-findings-column/spec.md`](../../docs/features/pr-findings-column/spec.md) | `modules/pulls/findings.ts`, `GET /repos/:id/pulls`, `PrMeta.findings` |
| Run cost badge | server + client | [`docs/features/run-cost-badge/spec.md`](../../docs/features/run-cost-badge/spec.md) | `agent_runs.cost_usd`, run-executor, reviews/pulls/trace reads |
