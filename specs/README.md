# specs: cross-package features

Specs of features that change more than one package. A spec that touches only one
package lives in `<package>/specs/<feature>/` instead. Each feature folder keeps
`spec.md` (what and why) and `plan.md` (steps) side by side, with the status at the
top. Every spec here is also linked from the `specs/README.md` of each package it
touches.

New specs are written by the `specreator` agent in the EARS template from
[`specreator/spec.md`](./specreator/spec.md); plans by `implementation-planner`.

| Feature | Packages | Spec | Status |
|---|---|---|---|
| Run cost badge | server + client | [`run-cost-badge/spec.md`](./run-cost-badge/spec.md) | draft |
| PR findings column | server + client | [`pr-findings-column/spec.md`](./pr-findings-column/spec.md) | implemented |
| PR self review (skill + hooks) | tooling, all packages | [`pr-self-review/spec.md`](./pr-self-review/spec.md) | draft |
| Skills | server + client + engine | [`skills/spec.md`](./skills/spec.md) | implemented |
| Skill versions | server + client | [`skill-versions/spec.md`](./skill-versions/spec.md) | implemented |
| Conventions Extractor | server + client | [`conventions-extractor/spec.md`](./conventions-extractor/spec.md) | implemented |
| devdigest-mcp | server + mcp | [`devdigest-mcp/spec.md`](./devdigest-mcp/spec.md) | in progress |
| Blast Radius | server + client + mcp | [`blast-radius/spec.md`](./blast-radius/spec.md) | implemented |
| Specreator (agent + hook), SPEC-01 | tooling, all packages | [`specreator/spec.md`](./specreator/spec.md) | draft |
| Project Context, SPEC-02 | server + client + engine (contracts) | [`project-context/spec.md`](./project-context/spec.md) | approved |
| Workflow retro (skill), SPEC-03 | tooling, all packages | [`workflow-retro/spec.md`](./workflow-retro/spec.md) | approved |
| PR Brief, SPEC-04 | server + client | [`pr-brief/spec.md`](./pr-brief/spec.md) | draft |
| LLM call deadlines, SPEC-05 | server + engine | [`llm-call-deadlines/spec.md`](./llm-call-deadlines/spec.md) | draft |
| Intent Layer, SPEC-06 | server + client + engine | [`intent-layer/spec.md`](./intent-layer/spec.md) | approved |
