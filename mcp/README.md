# devdigest-mcp

Local stdio MCP server that lets a coding agent (Claude Code or any MCP client)
use DevDigest: list reviewer agents, review a pull request, read findings and the
repo's conventions. It is a thin adapter over the DevDigest API; the API must be
running (`./scripts/dev.sh`). Spec: [`../docs/features/devdigest-mcp/spec.md`](../docs/features/devdigest-mcp/spec.md).

## Tools

| Tool | What it does | Writes? |
|---|---|---|
| `list_agents` | Reviewer agents with ids, names and models | no |
| `run_agent_on_pr` | Starts a review of `owner/name` PR #N with one agent, waits up to `wait_seconds` (default 90), returns verdict + findings | yes (spends LLM tokens) |
| `get_findings` | Verdict + findings of an earlier run by `run_id` | no |
| `get_conventions` | Accepted coding conventions of a repo, with evidence location | no |
| `get_blast_radius` | Impact map of `owner/name` PR #N: changed symbols, their callers (`file:line`), affected endpoints and crons, read from the repo index (`GET /pulls/:id/blast`) | no |

The verdict is computed from the grounded findings: none → `approve`, findings
that trip the agent's gate → `request_changes`, otherwise `comment`.

## Run

Claude Code picks the server up from `.mcp.json` in the repo root (it asks once
before trusting a project-scoped server). By hand:

```sh
cd mcp && pnpm install
DEVDIGEST_API_URL=http://127.0.0.1:3001 pnpm --silent exec tsx src/main.ts
```

| Env | Default | Notes |
|---|---|---|
| `DEVDIGEST_API_URL` | `http://127.0.0.1:3001` | Base URL of the DevDigest API |

## Develop

```sh
cd mcp && pnpm typecheck && pnpm test
```

Tests use a fake API (`test/helpers/fake-api.ts`) and an in-memory MCP transport;
`test/stdio.test.ts` spawns the real entry point. No test calls the API, an LLM or
GitHub.
