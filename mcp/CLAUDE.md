# mcp (`@devdigest/mcp`)

Conventions for the devdigest-mcp server. What it does and how to run it is in
`README.md` in this folder; the code map is `docs/README.md`; the feature spec is
[`../docs/features/devdigest-mcp/spec.md`](../docs/features/devdigest-mcp/spec.md).

## Rules

- This package is a thin adapter over the DevDigest HTTP API (`DEVDIGEST_API_URL`,
  default `http://127.0.0.1:3001`). No database, no secrets, no server code at
  runtime. If a tool needs data the API does not expose, add a route in `server/`.
- Import `@devdigest/shared` with `import type` only. `test/boundary.test.ts` fails on
  a value import, on a relative import that leaves `src/`, and on `console.log`.
- stdout is the MCP protocol channel. Log with `console.error` only.
- Tool inputs are flat scalars (string, integer, boolean, enum). No nested objects or
  arrays: models other than Claude get them wrong more often.
- Every tool returns `structuredContent` plus the same data as text (`ok()` in
  `src/result.ts`). PR-derived lists go through `ok(result, '<listKey>')` so they land
  in an escaped `<untrusted_pr_content>` block.
- Every error tells the agent what to do next (`ToolError` in `src/result.ts`). A
  state that is not a failure (run still running, no conventions yet) is a normal
  result with `next_step`, not `isError`.
- The verdict is computed in `src/format.ts` (`computeVerdict`), never read from the
  model's `review.verdict`.
- Keep `SERVER_INSTRUCTIONS` and each tool description under 1 000 characters: they
  cost context in every session. `test/protocol.test.ts` checks both.

## Gotchas

- This package uses pnpm (`pnpm-lock.yaml`), like `server/`.
- Do not add a `"zod/*"` path alias to `tsconfig.json`. It sends the SDK's own
  `zod/v3` imports to a second copy of the zod types, and `tsc` then runs out of
  memory on `registerTool` ("Type instantiation is excessively deep").
- vitest has no `@devdigest/shared` alias on purpose: type-only imports are erased,
  and a value import would fail the run, which is the point.
- `test/stdio.test.ts` spawns `src/main.ts` through `node_modules/.bin/tsx`; run
  `pnpm install` first.
