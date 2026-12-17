# devdigest-mcp: plan

Status: in progress · Spec: [`spec.md`](./spec.md)

Done: 1–6. Next: 7 (needs the running stack).

1. Spec + plan (this folder); link from `server/specs/README.md` and
   `mcp/specs/README.md`.
2. Server: `RunDetail` contract (`review-api.ts`), `getAgentRun` in
   `run.repo.ts`, `reviewForRun` in `review.repo.ts`, `ReviewService.getRun`,
   `GET /runs/:id`; `test/runs-detail.it.test.ts`; `server/README.md`,
   `server/docs/README.md`.
3. `mcp/` package skeleton: `package.json`, `tsconfig.json` (aliases
   `@devdigest/shared` → `../server/src/vendor/shared`, `zod` → own copy),
   `vitest.config.ts`, `CLAUDE.md`, `README.md`, `LEARNINGS.md`,
   `docs/README.md`, `specs/README.md`.
4. `mcp/src`: `api-client.ts`, `resolve.ts`, `format.ts`, `instructions.ts`,
   `tools/*.ts`, `server.ts`, `main.ts`.
5. Tests: unit (fake API client), protocol (in-memory transport), stdio smoke,
   size budget, boundary.
6. Wiring: `.mcp.json`, root `CLAUDE.md` (map + commands), CI workflow
   `.github/workflows/mcp.yml`, `TESTING.md` suite map.
7. Evals ([`evals.md`](./evals.md)), manual check in Claude Code.
8. LEARNINGS via `engineering-insights`; `pr-self-review`.
