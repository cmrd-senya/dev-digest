# mcp: code map

Where things are in `@devdigest/mcp`. Usage is in [`../README.md`](../README.md), the
rules in [`../CLAUDE.md`](../CLAUDE.md), past pitfalls in [`../LEARNINGS.md`](../LEARNINGS.md),
specs in [`../specs/`](../specs/README.md).

## Map

| Concern | Path |
|---|---|
| stdio entry point (env, transport) | `src/main.ts` |
| Server assembly (name, instructions, the five tools) | `src/server.ts` (`buildMcpServer`), `src/instructions.ts` |
| HTTP client for the DevDigest API, error types | `src/api-client.ts` (`HttpApiClient`, `ApiError`, `ApiUnreachableError`) |
| `owner/name` / PR number / agent name → ids | `src/resolve.ts` |
| Projection to concise output, verdict, truncation, size budget | `src/format.ts` (`toRunFindings`, `computeVerdict`, `fitBudget`) |
| Result helpers: text copy, untrusted block, errors with next steps | `src/result.ts` (`ok`, `fail`, `ToolError`, `guarded`) |
| Input and output zod schemas | `src/schemas.ts` |
| One file per tool | `src/tools/*.ts` |
| Injected API, clock and sleep | `src/deps.ts` |
| Tests | `test/` (`tools`, `protocol`, `boundary`, `stdio`; fakes in `test/helpers/fake-api.ts`) |

## Flows

**run_agent_on_pr.** `GET /repos` (find `owner/name`) → `GET /repos/:id/pulls` (find
the number; syncs from GitHub) → `GET /agents` (id, then exact name) →
`GET /pulls/:id` (refresh files, best effort) → `GET /pulls/:id/runs/active` (reuse
this agent's in-flight run) or `POST /pulls/:id/review` → poll `GET /runs/:id`
every 2 s growing to 5 s until terminal or `wait_seconds` → `toRunFindings`.

**get_findings.** `GET /runs/:id` → `toRunFindings` (repo and PR number come from
the run).

**get_conventions.** `GET /repos` → `GET /repos/:id/conventions` → filter by status
→ cap and budget.

**get_blast_radius.** `GET /repos` → `GET /repos/:id/pulls` (number → id) →
`GET /pulls/:id` (refresh files) → `GET /pulls/:id/blast` → `toOutput` + `next_step`
→ budget. `downstream`, `impacted_endpoints` and `impacted_crons` come from repo code
and go in the untrusted block (`ok(result, [...keys])`).
