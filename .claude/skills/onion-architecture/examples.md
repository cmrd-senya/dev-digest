# Examples: bad → good, from this repo

Each "bad" snippet is real code from `server/src` as of 2026-12-02. These are
baselined violations; see [references/enforcement.md](references/enforcement.md).
Each "good" version shows the target shape. Line numbers drift, so search for the
quoted code.

---

## 1. A route that queries Drizzle

**Bad.** `modules/settings/routes.ts:49-66`, `PUT /settings`:

```ts
import { and, eq } from 'drizzle-orm';
import * as t from '../../db/schema.js';

app.put('/settings', { schema: { body: SettingsUpdate } }, async (req) => {
  const { workspaceId, userId } = await getContext(container, req);
  const body = req.body;
  for (const [key, value] of Object.entries(body)) {
    await container.db
      .insert(t.settings)
      .values({ workspaceId, userId, key, value })
      .onConflictDoUpdate({
        target: [t.settings.workspaceId, t.settings.userId, t.settings.key],
        set: { value },
      });
  }
  const rows = await container.db.select().from(t.settings)
    .where(eq(t.settings.workspaceId, workspaceId));
  return rowsToSettings(rows);
});
```

What is wrong:
- Presentation reaches infrastructure directly (`only-infra-touches-db`).
- N separate writes with no transaction, so a failure halfway leaves the settings
  partly saved.
- The "upsert then re-read" orchestration cannot be tested without Postgres.

**Good:**

```ts
// routes.ts: presentation
app.put('/settings', { schema: { body: SettingsUpdate } }, async (req): Promise<Settings> => {
  const { workspaceId, userId } = await getContext(container, req);
  return container.settings.service.update(workspaceId, userId, req.body);
});

// service.ts: application
export interface SettingsRepository {
  listFor(workspaceId: string, tx?: TxScope): Promise<SettingEntry[]>;
  upsertMany(workspaceId: string, userId: string, entries: SettingEntry[], tx?: TxScope): Promise<void>;
}
export class SettingsService {
  constructor(private readonly deps: { settings: SettingsRepository; uow: UnitOfWork }) {}
  update(workspaceId: string, userId: string, patch: SettingsUpdate): Promise<Settings> {
    return this.deps.uow.run(async (tx) => {
      await this.deps.settings.upsertMany(workspaceId, userId, toEntries(patch), tx);
      return entriesToSettings(await this.deps.settings.listFor(workspaceId, tx));
    });
  }
}

// repository.ts: infrastructure (DrizzleSettingsRepository, see references/drizzle.md)
```

---

## 2. A service that builds its own infrastructure

**Bad.** `modules/reviews/service.ts:33-37`, plus `modules/reviews/routes.ts:22`
and `app.ts:82`:

```ts
export class ReviewService {
  constructor(private container: Container) {
    this.repo = new ReviewRepository(container.db);
    this.agents = container.agentsRepo;
    this.executor = new ReviewRunExecutor(container, this.repo, this.agents);
  }
}
// routes.ts
const service = new ReviewService(container);
// app.ts
const reaped = await new ReviewService(container).reapStaleRuns();
```

What is wrong:
- Application runs `new` on infrastructure, so it cannot be tested without a DB.
- It takes the whole `Container` as a service locator, so its real dependencies are
  hidden. This also causes the `container.ts ↔ modules` import cycles.
- It is built in two places, and `container.reviewRepo` is a third `ReviewRepository`
  instance.

**Good:**

```ts
// modules/reviews/application/ports.ts
export interface ReviewDeps {
  reviews: ReviewRepository;          // port
  agents: AgentDirectory;             // narrow port over the agents capability
  runs: RunEvents;                    // port over runBus
  llm: (provider: Provider) => Promise<LLMProvider>;
  uow: UnitOfWork;
}
// modules/reviews/application/review.service.ts
export class ReviewService { constructor(private readonly deps: ReviewDeps) {} }

// modules/reviews/index.ts
export function buildReviewsModule(deps: ReviewDeps) {
  return { service: new ReviewService(deps) };
}

// platform/container.ts: the only place with `new Drizzle…`
get reviews() {
  return (this._reviews ??= buildReviewsModule({
    reviews: this.reviewRepo, agents: this.agentsRepo, runs: this.runBus,
    llm: (p) => this.llm(p), uow: this.uow,
  }));
}
// routes.ts and app.ts both use container.reviews.service
```

---

## 3. A persistence type leaking into the application ring

**Bad.** `modules/reviews/service.ts:4` and `resolveTargets`:

```ts
import type { AgentRow } from '../../db/rows.js';        // = typeof t.agents.$inferSelect

async resolveTargets(workspaceId: string, opts: {…}): Promise<AgentRow[]> { … }
```

What is wrong: a type-only import still couples the use case to the table layout. A
renamed column breaks the service. Every DB column, including internal ones, becomes
part of the service's API.

**Good:** the port returns the fields the use case needs, in a type the application
ring owns. The repository maps the row:

```ts
// application/ports.ts
export interface ReviewAgent { id: string; name: string; provider: Provider; model: string; systemPrompt: string; strategy: ReviewStrategy; repoIntel: boolean }
export interface AgentDirectory {
  getById(workspaceId: string, id: string): Promise<ReviewAgent | null>;
  listEnabled(workspaceId: string): Promise<ReviewAgent[]>;
}
// infrastructure: toReviewAgent(row: AgentRow): ReviewAgent
```

---

## 4. A helper that takes `Container` and queries

**Bad.** `modules/settings/feature-models.ts:36-48`:

```ts
export async function getFeatureModelOverride(container: Container, workspaceId: string, id: FeatureModelId) {
  const rows = await container.db.select({ key: t.settings.key, value: t.settings.value })
    .from(t.settings).where(eq(t.settings.workspaceId, workspaceId));
  const fm = (rowsToSettings(rows) as { feature_models?: Record<string, unknown> }).feature_models;
  const parsed = FeatureModelChoice.safeParse(fm?.[id]);
  return parsed.success ? parsed.data : undefined;
}
```

What is wrong: a single function mixes a query, `jsonb` parsing (an edge) and a rule
(fall back to the registry default). It also takes the whole `Container`.

**Good:** split by ring.

```ts
// domain (pure): the rule
export function pickFeatureModel(override: FeatureModelChoice | undefined, id: FeatureModelId): FeatureModelChoice {
  return override ?? DEFAULTS[id];
}
// application: the port other modules use (exposed on the container)
export interface FeatureModelResolver { resolve(workspaceId: string, id: FeatureModelId): Promise<FeatureModelChoice> }
// infrastructure: the repository reads settings and safeParses the jsonb (the edge)
async featureModelOverride(workspaceId: string, id: FeatureModelId): Promise<FeatureModelChoice | undefined>
```

---

## Good examples already in the repo

- **`reviewer-core`**: a pure core. No DB, filesystem or env access. Its only side
  effect is a call on the injected `LLMProvider`. This is what a `domain/` folder
  aims for.
- **`modules/pulls/findings.ts`** (`latestReviewIdsByPr`, `summarizeFindings`) and
  **`modules/pulls/status.ts`**: pure domain functions with unit tests that need no
  Docker (`test/pulls-findings.test.ts`, `test/pulls-status.test.ts`). The route
  feeding them rows is the part still to migrate.
- **`src/vendor/shared/adapters.ts` + `src/adapters/mocks.ts`**: ports for every
  external system, each with a mock. New module ports follow the same pattern.
- **`platform/container.ts` with `ContainerOverrides`**: already a composition root.
  It needs to build modules too, not only adapters.
