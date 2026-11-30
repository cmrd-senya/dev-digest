# e2e: code map

Where things are in the browser suite. The flow format and how to run it are in
[`../README.md`](../README.md), the rules in [`../CLAUDE.md`](../CLAUDE.md), past
pitfalls in [`../LEARNINGS.md`](../LEARNINGS.md).

In this package `specs/` already means **flows**: `specs/NN-name.flow.json`, one
browser journey each. Feature specs (what a feature should do) live with the
package that implements it (`client/specs/`, `server/specs/`) or in
`docs/features/` at the repo root; a flow here is the executable check of one.

## Map

| Concern | Path |
|---|---|
| Runner (reads flows, calls `agent-browser`, substitutes `{BASE}`) | `run.ts` |
| `stdoutIncludes` assertion helper | `lib/assert.ts` |
| Browser config | `agent-browser.json` |
| Hermetic stack (own Postgres/API/web ports, seeded, torn down) | `../scripts/e2e.sh` |
| CI | `.github/workflows/e2e-web.yml` (repo root) |

## Flows and what they cover

| Flow | Covers |
|---|---|
| `01-app-boot` | app root redirects to the seeded repo's PR list |
| `02-repo-pulls-detail` | PR list → PR detail |
| `03-agents` | agents screen |
| `04-pr-findings` | Agent runs tab: seeded run accordion, verdict, finding card |
| `05-pr-diff` | diff tab |
| `06-onboarding` | onboarding |
| `07-settings` | settings |

Flows read seeded data only (`acme/payments-api`, PR #482: 1 CRITICAL + 1 WARNING
finding) and never trigger a model call.
