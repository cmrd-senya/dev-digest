# Enforcement: dependency-cruiser

The dependency rule is checked by a tool, not only by review.
`server/.dependency-cruiser.cjs` holds the rules, and CI runs them in the `typecheck`
job of `.github/workflows/server-unit.yml`. It takes about a second and needs no Docker.

```sh
cd server
pnpm arch:check       # depcruise src --config .dependency-cruiser.cjs --ignore-known
pnpm arch:baseline    # rewrite .dependency-cruiser-known-violations.json from the current code
```

> Status: the config, scripts and CI step are added in phase 2 of
> `server/specs/onion-architecture/plan.md`. Until then these commands do not exist.

## The rules

| Rule | Severity | Fires when | Fix |
|---|---|---|---|
| `only-infra-touches-db` | error | a file in `src/modules/**` that is not under `infrastructure/`, not `repository.ts` and not under `repository/` imports `src/db/**` or `drizzle-orm` (type-only imports count) | Move the query into a repository method behind a port. Replace `db/rows` types with domain or shared types. |
| `domain-is-pure` | error | `modules/<m>/domain/**` imports anything except its own `domain/`, `src/vendor/shared/` or `src/platform/errors.ts`, or imports a Node core module | Pass the value in as a parameter, or move the code to `application/` |
| `application-no-infra` | error | `modules/<m>/application/**` imports `/infrastructure/`, `src/db/`, `src/adapters/`, `platform/container.ts`, `fastify` or `drizzle-orm` | Declare a port in `application/` and let the composition root inject the implementation |
| `routes-no-infra` | error | a `routes.ts` imports `/infrastructure/`, `repository.ts` or `repository/` | Call a use case. The module factory wires the repository. |
| `no-cross-module` | error | `modules/<a>/**` imports `modules/<b>/**` (b ≠ a, b ≠ `_shared`) | Expose the capability on the container as a port (`container.repoIntel`), or move a shared constant to `@devdigest/shared` |
| `no-sdk-in-modules` | error | `src/modules/**` imports `octokit`, `openai`, `@anthropic-ai/sdk` or `simple-git` | Use the adapter port from the container (`server/CLAUDE.md`, "External systems") |
| `no-circular` | warn | any import cycle | Usually a service importing `Container`. Take narrow ports instead. |

Reading a failure:

```
error only-infra-touches-db: src/modules/settings/routes.ts → src/db/schema.ts
       ^rule                  ^the importing file            ^what it may not import
```

## The baseline

`server/.dependency-cruiser-known-violations.json` freezes the violations that
existed when the rules were introduced (16 errors and 5 warnings on 2026-12-02; the
list is in spec R3.2). `--ignore-known` skips exactly those, so:

- **New code must be clean.** A new violation fails CI even in a module that already
  has baselined ones.
- **The baseline only shrinks.** Never run `arch:baseline` to make a new violation go
  away. A PR whose diff adds lines to the baseline file is rejected in review.
- **After fixing violations**, run `pnpm arch:baseline` in the same PR and commit the
  smaller file. Check its diff: only removals.
- A known violation is matched by its `from → to` pair. If you move a violating import
  into another file, it counts as a new violation. Fix it rather than moving it.

## Editing the rules

- Rules are regexes on paths relative to `server/`. `$1` in `pathNot` refers to the
  group captured in `from.path`, which is how `no-cross-module` says "the same module".
- `tsPreCompilationDeps: true` keeps type-only imports in the graph (spec D7).
  `tsConfig` resolves the `.js` suffixes and the `@devdigest/*` aliases.
- `src/vendor/` and `clones/` are excluded.
- A rule change is a spec change. Update `server/specs/onion-architecture/spec.md` R2
  and the table above in the same PR.
- After editing, plant a violation and confirm the rule fires, then remove it. A rule
  that never fires is worse than no rule.

## What the tool cannot see

- Business rules hidden inside an exempt file (`repository.ts` deciding things).
- A service that takes the whole `Container` through a type the tool cannot trace.
  This is visible only as a `no-circular` warning.
- A use case doing two things, a fat handler that does not import the DB, a port that
  mimics SQL.

Those are covered by the review checklist in `SKILL.md`.

## Sources

- dependency-cruiser rules reference: https://github.com/sverweij/dependency-cruiser/blob/main/doc/rules-reference.md
- Sairyss, domain-driven-hexagon (a dependency-cruiser rule example): https://github.com/Sairyss/domain-driven-hexagon
- Remo H. Jansen, fresh-onion (an alternative that was not chosen; spec D4): https://dev.to/remojansen/enforce-clean-architecture-in-your-typescript-projects-with-fresh-onion-45pi
- lastminute.com, incremental rollout of boundary rules *(not opened)*: https://technology.lastminute.com/how-we-enforce-architecture-boundaries-at-scale-on-our-app/
