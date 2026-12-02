# Drizzle: repositories, mappers and transactions

Drizzle and Postgres are infrastructure. The application ring sees only repository
**ports** in its own language. For the query builder, relations and migrations see
the `drizzle-orm-patterns` skill; for table design see `postgresql-table-design`.

> Palermo: "The database is not the center. It is external."

## The port (application ring)

```ts
// modules/settings/service.ts (thin) or modules/<m>/application/ports.ts (full)
import type { TxScope } from '../_shared/unit-of-work.js';

export interface SettingEntry { key: string; value: unknown }

export interface SettingsRepository {
  listFor(workspaceId: string, tx?: TxScope): Promise<SettingEntry[]>;
  upsertMany(workspaceId: string, userId: string, entries: SettingEntry[], tx?: TxScope): Promise<void>;
}
```

- Name methods after what the use case needs (`listFor`, `findLatestReviewPerAgent`,
  `markRunFailed`), not after SQL (`select`, `update`). Fowler: a repository is "a
  collection-like interface for accessing domain objects".
- Parameters and results are domain types, `@devdigest/shared` types, or plain values.
  **No `$inferSelect` / `$inferInsert`, no `SQL`, no column objects.**
- Every method is scoped by `workspaceId` (`server/CLAUDE.md`).
- Every method that may run inside a transaction takes `tx?: TxScope` as its last argument.

## The implementation (infrastructure ring)

```ts
// modules/settings/repository.ts (thin) or modules/<m>/infrastructure/settings.repository.ts
import { eq } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import { executor } from '../../db/unit-of-work.js';
import type { TxScope } from '../_shared/unit-of-work.js';
import type { SettingEntry, SettingsRepository } from './service.js';

type SettingRow = typeof t.settings.$inferSelect;           // stays in this file
const toEntry = (r: Pick<SettingRow, 'key' | 'value'>): SettingEntry => ({ key: r.key, value: r.value });

export class DrizzleSettingsRepository implements SettingsRepository {
  constructor(private readonly db: Db) {}

  async listFor(workspaceId: string, tx?: TxScope): Promise<SettingEntry[]> {
    const rows = await executor(this.db, tx)
      .select({ key: t.settings.key, value: t.settings.value })
      .from(t.settings)
      .where(eq(t.settings.workspaceId, workspaceId));
    return rows.map(toEntry);
  }
  // …
}
```

- The class name says the technology (`Drizzle…Repository`). The port name does not.
- `implements` the port, so the compiler checks the two stay in sync.
- **Map every row.** `toX(row)` functions live in the repository file or in
  `infrastructure/<m>.mapper.ts`. The mapper is where Drizzle quirks are absorbed:
  `numeric` columns come back as strings unless declared `mode: 'number'`, `SUM()`
  needs `::float8` plus `.mapWith(Number)` (`server/LEARNINGS.md`), and timestamps
  become `Date` or ISO strings as the port says.
- `src/db/rows.ts` (`AgentRow`, `PullRow`, …) is infrastructure. Existing services
  that import it are baselined violations. New application code must not import it.
- Repositories do not decide. A `WHERE` built from a value the domain computed is fine.
  A threshold or rule hard-coded in the query ("stale = 7 days") belongs in the domain,
  passed in as a parameter.
- Avoid N+1 queries: one `IN` query, then group in JS (`server/docs/README.md`).

## Transactions: `UnitOfWork` + `tx ?? db`

The use case decides what is atomic. The repository decides how SQL runs. Drizzle's
`tx` object must not leak into the application ring, so it travels as an opaque
`TxScope`.

```ts
// modules/_shared/unit-of-work.ts: application port, types only, no Drizzle
declare const txScopeBrand: unique symbol;
export type TxScope = { readonly [txScopeBrand]: true };

export interface UnitOfWork {
  run<T>(work: (tx: TxScope) => Promise<T>): Promise<T>;
}
```

```ts
// src/db/unit-of-work.ts: infrastructure
import type { Db } from './client.js';
import type { TxScope, UnitOfWork } from '../modules/_shared/unit-of-work.js';

type DrizzleTx = Parameters<Parameters<Db['transaction']>[0]>[0];
export type DbExecutor = Db | DrizzleTx;

/** The one place a TxScope is turned back into a Drizzle executor. */
export function executor(db: Db, tx?: TxScope): DbExecutor {
  return (tx as unknown as DrizzleTx | undefined) ?? db;
}

export class DrizzleUnitOfWork implements UnitOfWork {
  constructor(private readonly db: Db) {}
  run<T>(work: (tx: TxScope) => Promise<T>): Promise<T> {
    return this.db.transaction((tx) => work(tx as unknown as TxScope));
  }
}
```

```ts
// application: the use case owns the boundary
async update(workspaceId: string, userId: string, patch: SettingsPatch) {
  return this.deps.uow.run(async (tx) => {
    await this.deps.settings.upsertMany(workspaceId, userId, toEntries(patch), tx);
    return toSettings(await this.deps.settings.listFor(workspaceId, tx));
  });
}
```

- These snippets were type-checked against this repo's `Db` (Drizzle 0.45,
  postgres-js) on 2026-12-02.
- `unit-of-work.ts` and `src/db/unit-of-work.ts` do not exist yet. The first module
  that needs a transaction creates both, and `container.ts` gets a `uow` getter
  (`this._uow ??= new DrizzleUnitOfWork(this.db)`).
- `db.transaction` commits when the callback resolves and rolls back when it throws.
  `tx.rollback()` works by throwing. A nested `tx.transaction()` creates a savepoint
  (Drizzle docs). Use cases roll back by throwing an `AppError`, never by calling
  `rollback()`.
- Calls without `tx` run on the pool, outside any transaction. That is the default
  for reads.
- Keep transactions short. **Never** hold one open across an LLM call, a GitHub call or
  a git clone. Read, call the external system outside the transaction, then
  `uow.run()` the writes.
- Tests: the fake `UnitOfWork` simply calls `work({} as TxScope)`. See [testing.md](testing.md).

## Queries that need no domain model

Sairyss: "Queries may bypass domain and repository layers" (the CQRS read side). In
this repo that means read-only list endpoints, such as the PR list aggregates, may
use a **query repository** that returns the `@devdigest/shared` DTO directly, with
no domain mapping. It is still a repository behind a port, called from a use case.
The route still does not run SQL.

## Schema and migrations

`src/db/schema/*.ts` and `src/db/migrations/**` are infrastructure. A schema change
is: edit `db/schema/<domain>.ts`, run `pnpm db:generate`, review the SQL, run
`pnpm db:migrate`. Never hand-edit a migration. Check `src/db/schema/` before adding
a table, because tables for future milestones already exist.

## Sources

- Drizzle, Transactions: https://orm.drizzle.team/docs/transactions
- Drizzle, Goodies (`$inferSelect`, `InferSelectModel`): https://orm.drizzle.team/docs/goodies
- Lazar Nikolov (Sentry), Atomic Repositories in Clean Architecture and TypeScript: https://blog.sentry.io/atomic-repositories-in-clean-architecture-and-typescript
- Martin Fowler, Repository: https://martinfowler.com/eaaCatalog/repository.html
- Palermo, The Onion Architecture part 1: https://jeffreypalermo.com/2008/07/the-onion-architecture-part-1/
- Sairyss, domain-driven-hexagon: https://github.com/Sairyss/domain-driven-hexagon
