# Onion Architecture for server modules: implementation plan

Spec: [`spec.md`](./spec.md). Status: phase 1 done (2026-12-02); `references/migration.md`
has the generic procedure, and the `settings` worked example is added in phase 3.
Do the phases in order; each one ends green on its own. Before editing, read
`server/CLAUDE.md`, `server/docs/README.md` and `server/LEARNINGS.md`.

## What is deliberately not in this plan

- No migration of `pulls`, `polling`, `workspace`, `reviews` or `repo-intel`.
  Each gets its own later PR, which shrinks the baseline.
- No DB schema change, no new route, no contract change, no client change.
- No edits to the vendored skills (`fastify-best-practices`, `drizzle-orm-patterns`,
  `zod`), which are pinned by `skills-lock.json`.
- No new npm package: `dependency-cruiser` 17.4.3 is already installed.

## Phase 1: Skill (`.claude/skills/onion-architecture/`)

1. `SKILL.md`: frontmatter (R1.1), the 4 rings plus the composition root, the 12 hard rules,
   the import matrix, the "where does this code go?" decision tree, the review checklist,
   the precedence over vendored skills (R1.7), and links to `references/*`.
2. `references/rings-and-rules.md`: ring definitions, the full/thin module rule (D1),
   ring skipping (D6), and a glossary (port, adapter, use case, composition root).
3. `references/fastify.md`: routes and jobs as driving adapters, the handler shape
   (Zod schemas → `getContext` → one use case → DTO), encapsulation and `fastify-plugin`,
   and why the container is not decorated onto the instance for handlers.
4. `references/drizzle.md`: the repository port in `application/`, the Drizzle
   implementation in `infrastructure/`, row ↔ domain mappers, keeping `$inferSelect`
   inside infrastructure, `UnitOfWork` + `tx ?? db` (R1.5), and the `numeric`
   `mode: 'number'` learning.
5. `references/zod-boundaries.md`: the list of edges, no re-parsing inside, and `.brand()`
   (Zod 3 docs) (R1.6).
6. `references/errors.md`: domain and application code throws `AppError` subclasses,
   the error handler builds the envelope, and Drizzle's rollback error maps to an `AppError`.
7. `references/testing.md`: domain tests are pure unit tests; use-case tests use
   in-memory fakes of ports; repository tests are `*.it.test.ts`; external systems are
   mocked through `adapters/mocks.ts`.
8. `references/enforcement.md`: the rules table (spec R2), how to read a depcruise
   error, `arch:check` / `arch:baseline`, and "the baseline only shrinks" (R3.3).
9. `examples.md`: four bad → good pairs from the repo (R1.4), with paths and line numbers.
10. `references.md`: the sources from the research plan §9 (R1.9).

**Done when:** the files exist and `SKILL.md` is ≤ ~300 lines.

## Phase 2: Enforcement (`server/`)

11. Add `server/.dependency-cruiser.cjs` with the 7 rules from spec R2 and these options:
    `tsConfig: { fileName: 'tsconfig.json' }`, `tsPreCompilationDeps: true`,
    `doNotFollow: node_modules`, and `exclude: ^clones/|^src/vendor/`. Start from
    the probe config used for the spec. Its `only-infra-touches-db` and
    `no-cross-module` rules are already verified.
12. Add `arch:check` and `arch:baseline` to `server/package.json` (R3.1).
13. Run `pnpm arch:baseline`. Check that the result matches spec R3.2 (16 errors,
    5 warnings). If the numbers differ, explain why before committing.
14. Add a step to the `typecheck` job in `.github/workflows/server-unit.yml`:
    `pnpm exec depcruise src --config .dependency-cruiser.cjs --ignore-known`.
15. Prove A2: plant a Drizzle import in a service and a `fastify` import in a
    temporary `domain/` file, run `arch:check` and expect a non-zero exit, then revert.

**Done when:** A1 and A2 hold and `pnpm typecheck` is green.

## Phase 3: Template and pilot (`settings`)

16. `templates/module/`: a skeleton full module (R1.8).
17. Check A4: copy the template into `src/modules/example/` and run `pnpm typecheck`
    and `pnpm arch:check`. Then delete the copy.
18. Migrate `settings` (R4): move the Drizzle queries from `routes.ts` and
    `feature-models.ts` into `settings/repository.ts`, add `settings/service.ts`
    depending on a repository interface, wire it in `container.ts`, and leave
    `routes.ts` to call only the service.
19. Run the settings tests (`settings-models.it.test.ts` needs Docker;
    `settings-test-connection.test.ts` does not) and the full unit suite.
20. Regenerate the baseline and confirm only the `settings` entries are gone (A5).
21. Write `references/migration.md` from this migration, step by step.

**Done when:** A4, A5 and A7 hold.

## Phase 4: Docs, evals and wrap-up

22. Add the one-line pointer to `server/CLAUDE.md` (R5.1) and to `server/docs/README.md` (R5.3).
23. Add the catalog row to `.claude/skills/README.md` (R5.2).
24. Run the three evals through `skill-creator` (A6) and fix the skill until they pass.
25. Check A3 on a throwaway branch (CI goes red on a planted violation).
26. Set the spec and plan status to implemented, and add a row to `server/specs/README.md`
    (already added as draft).
27. Run `engineering-insights` and record Q1 in `server/LEARNINGS.md` "Open Questions".

## Files touched

| File | Change |
|---|---|
| `.claude/skills/onion-architecture/**` | new |
| `.claude/skills/README.md` | catalog row |
| `server/.dependency-cruiser.cjs` | new |
| `server/.dependency-cruiser-known-violations.json` | new, generated |
| `server/package.json` | 2 scripts |
| `.github/workflows/server-unit.yml` | 1 step |
| `server/src/modules/settings/*`, `server/src/platform/container.ts` | pilot migration |
| `server/CLAUDE.md`, `server/docs/README.md`, `server/specs/README.md`, `server/LEARNINGS.md` | docs |

## Risks

- **The baseline hides violations that move.** depcruise matches known violations
  by `from` and `to`. If a violating import moves to another file, it shows up as
  new and fails CI, which is the intended behavior. Mitigation: `enforcement.md`
  explains regenerating the baseline in the same PR as a fix.
- **Rules match on filenames in thin modules.** A file named `repository.ts` is
  exempt from `only-infra-touches-db`, so logic hidden there is not caught. The skill's
  review checklist covers this; depcruise does not.
- **The template rots.** It is not compiled in CI. A4 is checked by hand. If it rots,
  copy-type-check the template in a unit test later.
- **Type-only imports from `platform/container.ts`** in existing services are
  baselined. New `application/` code may not import it at all (`application-no-infra`),
  which forces narrow ports from the start.
