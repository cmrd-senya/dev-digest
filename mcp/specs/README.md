# mcp: specs

Feature specs that change this package. A spec that only touches the MCP server
lives here; a spec that spans packages lives in [`../../specs/`](../../specs/)
and is linked below. Write the spec before the code, keep `spec.md` (what and why)
and `plan.md` (steps) side by side, and mark the status at the top.

| Feature | Scope | Spec | MCP surface |
|---|---|---|---|
| devdigest-mcp | server + mcp | [`specs/devdigest-mcp/spec.md`](../../specs/devdigest-mcp/spec.md) | the package itself: five tools, stdio entry, `.mcp.json` |
| Blast Radius | server + client + mcp | [`specs/blast-radius/spec.md`](../../specs/blast-radius/spec.md) | `get_blast_radius` (real tool over `GET /pulls/:id/blast`) |
| Specreator (agent + hook) | tooling, all packages | [`specs/specreator/spec.md`](../../specs/specreator/spec.md) (draft) | none: writes specs in this folder and link rows in this README |
| Workflow retro (skill) | tooling, all packages | [`specs/workflow-retro/spec.md`](../../specs/workflow-retro/spec.md) (approved) | none: reads Claude Code transcripts, writes `docs/workflow-retros/` |
