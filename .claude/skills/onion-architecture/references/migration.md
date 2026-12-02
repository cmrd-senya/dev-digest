# Migrating an existing module

How to move a module that predates these rules (DB access in `routes.ts`, services
building their own repositories, `Container` passed everywhere) to the onion layout
without changing behavior. One module per PR.

> A worked example on `modules/settings` is added in phase 3 of
> `server/specs/onion-architecture/plan.md`.

## Before you start

1. Run `pnpm arch:check` and list the baseline entries for the module
   (`grep modules/<m>/ .dependency-cruiser-known-violations.json`). These are the
   targets of this PR.
2. Find the module's tests (`ls test | grep <m>`), including `*.it.test.ts`. Run them
   with Docker up and note what passes. They are the safety net. Do not change their
   assertions.
3. Decide: thin or full module ([rings-and-rules.md](rings-and-rules.md)). Most CRUD
   modules stay thin.

## Steps

1. **Repository first.** Create `repository.ts` (thin) or
   `infrastructure/<m>.repository.ts` (full). Move every `container.db` query from
   `routes.ts`, `helpers.ts` and the service into methods with domain names. Map rows
   to domain or shared types. Keep the SQL identical; this is a move, not a rewrite.
2. **Port.** Extract the repository's public methods into an interface in `service.ts`
   (thin) or `application/ports.ts` (full). The class `implements` it.
3. **Service.** Move the logic left in the handlers (loops, `if`s, the order of
   calls) into service methods. The constructor takes a `deps` object of ports, not
   `Container`. Pure rules go into `domain/` (full) or stay as pure helpers (thin).
4. **Module factory.** Add `index.ts` with `build<M>Module(deps)`, and a lazy getter
   in `platform/container.ts` that passes `new Drizzle<M>Repository(this.db)` and the
   adapters it needs.
5. **Routes.** Each handler becomes context → one service call → DTO. Delete the
   `drizzle-orm` and `db/schema` imports.
6. **Other entry points.** Search for every place the old service was constructed
   (`grep -rn "new <M>Service" src test`), for example `app.ts` building
   `ReviewService` for `reapStaleRuns`. Point each one at the container's module.
7. **Callers in other modules.** If another module imported this one's helper (a
   `no-cross-module` entry), expose the capability on the container or move the
   constant to `@devdigest/shared`.
8. **Transactions.** Where the old code did several writes in a row that must succeed
   together, wrap them in `uow.run()` now and add an `*.it.test.ts` case for the
   rollback.
9. **Tests.** Run the existing tests unchanged. Add a use-case test with fakes
   ([testing.md](testing.md)) for each rule that moved into the service or domain.
10. **Baseline.** Run `pnpm arch:baseline` and check the diff: only this module's
    entries are removed and nothing is added. Then run
    `pnpm arch:check && pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'`,
    plus the `.it` tests with Docker.

## Pitfalls

- **Behavior drift.** A move PR changes no SQL, no response shape and no error codes.
  Improve things in a follow-up.
- **Exported row types.** Existing repositories re-export `AgentRow` and similar
  types from `db/rows.ts`, and other modules depend on them. Replace them with a
  domain type at each consumer, one consumer at a time.
- **Container getters used as service locators.** `container.agentsRepo` returns a
  concrete class. When a migrated service needs it, type the dependency as an
  interface (`Pick<AgentsRepository, 'getById' | 'listEnabled'>` is acceptable as a
  first step) so tests can pass a fake.
- **Lazy construction order.** Container getters are lazy (`??=`). A module factory
  must not call a use case at construction time, or the order of getters starts to matter.
