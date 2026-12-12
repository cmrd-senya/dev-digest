# mcp: specs

Feature specs that change this package. A spec that only touches the MCP server
lives here; a spec that spans packages lives in [`../../docs/features/`](../../docs/features/)
and is linked below. Write the spec before the code, keep `spec.md` (what and why)
and `plan.md` (steps) side by side, and mark the status at the top.

| Feature | Scope | Spec | MCP surface |
|---|---|---|---|
| devdigest-mcp | server + mcp | [`docs/features/devdigest-mcp/spec.md`](../../docs/features/devdigest-mcp/spec.md) | the package itself: five tools, stdio entry, `.mcp.json` |
| Blast Radius | server + client + mcp | [`docs/features/blast-radius/spec.md`](../../docs/features/blast-radius/spec.md) | `get_blast_radius` (real tool over `GET /pulls/:id/blast`) |
