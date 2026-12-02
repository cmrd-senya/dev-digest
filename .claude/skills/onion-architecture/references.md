# Sources and rationale

Research date: 2026-12-02. Links were opened and returned HTTP 200, except those
marked *(not opened)*, which came from search results only. Full research notes:
`docs/research/onion-architecture/PLAN.md`. Decisions: `server/specs/onion-architecture/spec.md` §5.

## Onion Architecture (primary)

| Source | Takeaway used in this skill |
|---|---|
| Jeffrey Palermo, [The Onion Architecture: part 1](https://jeffreypalermo.com/2008/07/the-onion-architecture-part-1/) (2008) | "All coupling is toward the center". Repository interfaces sit in the core and their implementations at the edge. "The database is not the center." |
| Palermo, [part 3](https://jeffreypalermo.com/2008/08/the-onion-architecture-part-3/) (2008) | The four tenets. An outer layer may call any inner layer (our inward ring skipping, D6). |
| Palermo, [part 4: After Four Years](https://jeffreypalermo.com/2013/08/onion-architecture-part-4-after-four-years/) (2013) | Works with or without DDD/CQRS and needs no IoC container, so `Container` stays and there is no awilix (D5). |

## Related architectures

| Source | Takeaway |
|---|---|
| Robert C. Martin, [The Clean Architecture](https://blog.cleancoder.com/uncle-bob/2012/08/13/the-clean-architecture.html) (2012) | Dependencies "can only point inwards". Data that crosses a boundary is a simple structure, not an entity or a DB row (rule 5). |
| Alistair Cockburn, [Hexagonal Architecture](https://alistair.cockburn.us/hexagonal-architecture/) (2005) | Driving vs driven adapters (routes and jobs vs repositories and adapters). In-memory adapters for tests. |
| Herberto Graça, [Explicit Architecture](https://herbertograca.com/2017/11/16/explicit-architecture-01-ddd-hexagonal-onion-clean-cqrs-how-i-put-it-all-together/) (2017) | Ports belong to the core and fit its needs, "not simply mimic the tools APIs". Application services vs domain services. |
| Oliver Drotbohm, [Sliced Onion Architecture](https://odrotbohm.github.io/2023/07/sliced-onion-architecture) (2023) | Slice by business module. Mapping is often unnecessary when the app owns its DB (thin modules, D1). |
| Microsoft Learn, [Common web application architectures](https://learn.microsoft.com/en-us/dotnet/architecture/modern-web-apps-azure/common-web-application-architectures) | The Application Core has no outward dependencies. Infrastructure is instantiated only in the composition root (rule 10). |
| Martin Fowler, [Repository](https://martinfowler.com/eaaCatalog/repository.html) | A collection-like interface and a one-way dependency from data mapping to domain. |

## TypeScript / Node.js

| Source | Takeaway |
|---|---|
| Khalil Stemmler, [Clean Node.js Architecture](https://khalilstemmler.com/articles/enterprise-typescript-nodejs/clean-nodejs-architecture/) | Policy vs detail. "Domain layer code has 0 dependencies." A "too clean?" warning for small code. |
| Sairyss, [domain-driven-hexagon](https://github.com/Sairyss/domain-driven-hexagon) | Application services hold no domain logic. Queries may bypass the domain. Ill-suited to simple CRUD. A dependency-cruiser rule example. |
| Remo H. Jansen, [Enforce Clean Architecture with fresh-onion](https://dev.to/remojansen/enforce-clean-architecture-in-your-typescript-projects-with-fresh-onion-45pi) (2025) | A per-layer allowed-imports config. Its prose states the direction backwards; its config is right. Not chosen (D4). |
| Remo H. Jansen, [Onion architecture in Node.js with TypeScript and InversifyJS](https://dev.to/remojansen/implementing-the-onion-architecture-in-nodejs-with-typescript-and-inversifyjs-10ad) *(not opened)* | Background. A DI framework, which we do not use. |

## Fastify

| Source | Takeaway |
|---|---|
| [Encapsulation](https://fastify.dev/docs/latest/Reference/Encapsulation/) | Each `register` call is a context. `fastify-plugin` breaks encapsulation only for the plugin it wraps, so modules are registered without it. |
| [Decorators](https://fastify.dev/docs/latest/Reference/Decorators/) | Decoration is synchronous. No reference types in `decorateRequest`. Decorate the container once, not services. |
| [Plugins Guide](https://fastify.dev/docs/latest/Guides/Plugins-Guide/) | "Everything is a plugin." |
| [TypeScript](https://fastify.dev/docs/latest/Reference/TypeScript/) | Type providers. Module augmentation is global, so there is only one (`container`). |
| [@fastify/awilix](https://www.npmjs.com/package/@fastify/awilix) *(not opened)* | An official DI plugin. Considered and rejected (D5). |

## Drizzle

| Source | Takeaway |
|---|---|
| [Transactions](https://orm.drizzle.team/docs/transactions) | `db.transaction(async tx => …)`. `rollback()` throws. Nested calls create savepoints. |
| [Goodies](https://orm.drizzle.team/docs/goodies) | `$inferSelect` / `InferSelectModel`. These types stay inside infrastructure. |
| Lazar Nikolov (Sentry), [Atomic Repositories in Clean Architecture and TypeScript](https://blog.sentry.io/atomic-repositories-in-clean-architecture-and-typescript) (2024) | `tx ?? db`, a transaction port in the application layer, and mapping the rollback error. Our `UnitOfWork` adds an opaque `TxScope` so the Drizzle type does not leak. |

## Zod / boundaries

| Source | Takeaway |
|---|---|
| Alexis King, [Parse, don't validate](https://lexi-lambda.github.io/blog/2019/11/05/parse-don-t-validate/) (2019) | Parse once at the edge into refined types. "Push the burden of proof upward as far as possible, but no further." |
| [Zod 3 docs](https://v3.zod.dev) | The API version we use (3.25). `.brand()` is compile-time only. |
| [Zod 4 docs](https://zod.dev/api) | For contrast. Not our version. |
| [Runtime validation in TypeScript: where Zod ends](https://dev.to/gabrielanhaia/runtime-validation-in-typescript-where-zod-ends-and-the-type-system-begins-4e9e) *(not opened)* | The list of edges. No re-validation between internal functions. |

## Enforcement

| Source | Takeaway |
|---|---|
| [dependency-cruiser rules reference](https://github.com/sverweij/dependency-cruiser/blob/main/doc/rules-reference.md) | `forbidden`, `path` / `pathNot`, `$1` group matching, `circular`. |
| lastminute.com, [How we enforce architecture boundaries at scale](https://technology.lastminute.com/how-we-enforce-architecture-boundaries-at-scale-on-our-app/) *(not opened)* | Incremental rollout. Our version is a known-violations baseline. |
