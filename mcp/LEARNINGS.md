# Learnings: mcp

Notes left by earlier sessions for the next one. Append-only: add entries at the end
of a section, never rewrite existing ones. Entries are drafts until a human has
reviewed them. Written by the `engineering-insights` skill.

## What Works

## What Doesn't Work

## Codebase Patterns
- 2026-12-12: When a result has more than one repo/PR-derived field, pass all their keys to both `ok(result, keys)` and `fitBudget(result, listKey, keys)`; otherwise the extra fields (e.g. `impacted_endpoints`) land outside `<untrusted_pr_content>` and the budget is measured on different text than is sent. (`src/result.ts:35`, `UntrustedKeys`)

## Tool & Library Notes
- 2026-12-12: Claude Code starts this server from `.mcp.json` (`tsx src/main.ts`) once per session and never reloads it, so after a change to `src/` the session keeps serving the old tools; reconnect with `/mcp`, or check the new code by piping `initialize` + `tools/call` JSON-RPC lines into a fresh `pnpm --dir mcp exec tsx src/main.ts`. (no code location)

## Recurring Errors & Fixes

## Session Notes
- 2026-12-12: `get_blast_radius` implemented over `GET /pulls/:id/blast` (was a stub); `ok`/`toText`/`fitBudget` accept several untrusted keys.

## Open Questions
