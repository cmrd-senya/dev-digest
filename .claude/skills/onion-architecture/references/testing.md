# Testing per ring

The rings decide what kind of test you write. The rules from `TESTING.md` still hold:
tests live in `server/test/`, a DB-backed test is named `*.it.test.ts`, and no test
calls a real LLM, GitHub or git remote.

| Ring | Test kind | Doubles | File | Docker |
|---|---|---|---|---|
| Domain | pure unit test: values in, values out | none | `test/<module>-<concept>.test.ts` | no |
| Application | use-case test against ports | in-memory fakes of module ports + `adapters/mocks.ts` for external systems + a pass-through `UnitOfWork` | `test/<module>-service.test.ts` | no |
| Infrastructure (repository) | integration against real Postgres | none; testcontainers via `test/helpers/pg.ts` | `test/<module>-repository.it.test.ts` | yes |
| Infrastructure (adapter) | unit test with the SDK stubbed | stubbed client | `test/adapters.test.ts` etc. | no |
| Presentation | `buildApp()` + `app.inject()` with container overrides | `ContainerOverrides` | `test/routes-smoke.test.ts`, `test/<module>.it.test.ts` | depends |

## Domain

No setup and no mocks. If a domain test needs a mock, the code under test is not
domain code. `test/pulls-findings.test.ts` (`summarizeFindings`) is the model.

## Application: fakes of ports

A fake is a small in-memory implementation of the port, kept in `test/helpers/` and
reused across tests:

```ts
// test/helpers/fakes/settings.ts
import type { SettingEntry, SettingsRepository } from '../../../src/modules/settings/service.js';
import type { TxScope, UnitOfWork } from '../../../src/modules/_shared/unit-of-work.js';

export class InMemorySettingsRepository implements SettingsRepository {
  readonly rows = new Map<string, SettingEntry[]>();
  async listFor(workspaceId: string) { return this.rows.get(workspaceId) ?? []; }
  async upsertMany(workspaceId: string, _userId: string, entries: SettingEntry[]) {
    const byKey = new Map((this.rows.get(workspaceId) ?? []).map((e) => [e.key, e]));
    for (const e of entries) byKey.set(e.key, e);
    this.rows.set(workspaceId, [...byKey.values()]);
  }
}

export const passThroughUow: UnitOfWork = { run: (work) => work({} as TxScope) };
```

```ts
const service = buildSettingsModule({
  settings: new InMemorySettingsRepository(),
  uow: passThroughUow,
  secrets: new MockSecretsProvider(),
}).service;
```

- Prefer fakes over `vi.fn()` call assertions. Test what the use case returns and
  what ends up in the fake, not which methods were called.
- Because `implements SettingsRepository` is on the fake, a port change breaks the
  fake at compile time, not at run time.
- External systems use the existing mocks in `src/adapters/mocks.ts`
  (`MockLLMProvider`, a mock GitHub client, …). A new adapter port gets its mock there
  (`server/CLAUDE.md`).
- A fake is not a second implementation of business rules. If the fake needs logic,
  that logic belongs in the domain.

## Infrastructure: repositories against Postgres

- `*.it.test.ts`. It self-skips without Docker, so a green local run without Docker
  did not test the repository (`server/CLAUDE.md`).
- Test the mapping (row → domain), workspace scoping, and the SQL edge cases:
  `numeric` columns, `SUM()` casts, `NULL`s, unique conflicts.
- Test transactions once per use case that needs them: run a `DrizzleUnitOfWork`
  whose work throws halfway, then assert nothing was written.

## Presentation

Route tests go through `buildApp()` and `app.inject()`, with external systems
overridden through `ContainerOverrides`. Keep them few: one happy path and the error
envelope per route. The rules are already tested below.

## Sources

- Cockburn, Hexagonal Architecture (test the application through ports, with in-memory adapters): https://alistair.cockburn.us/hexagonal-architecture/
- Palermo part 3, tenet 4 (core runs without infrastructure): https://jeffreypalermo.com/2008/08/the-onion-architecture-part-3/
- Repo: `TESTING.md`, `server/src/adapters/mocks.ts`, `server/test/helpers/pg.ts`
