# e2e (`@devdigest/e2e`)

Conventions for browser flows. The spec format and runner are in `README.md` in this
folder: read it before writing or changing a flow.

- A flow is `specs/NN-name.flow.json`: an ordered list of agent-browser commands. There
  is no Playwright and no test framework.
- Use deterministic locators only (`--url`, `--text`, `find role|text|label`). Never
  use the agent-browser `chat` command.
- `wait --text` / `wait --url` are the assertions: a timeout fails the step.
- Flows read seeded data only (`acme/payments-api`, PR #482, the built-in agents) and
  must not trigger an LLM call.
- Run with `./scripts/e2e.sh` from the repo root. It starts an isolated stack
  (Postgres :5433, API :3101, web :3100) and tears it down. Running `npm test` against
  the normal dev database fails flows 02/04/05, because they assume the seeded repo is
  the only one.
- This package uses npm, not pnpm.
