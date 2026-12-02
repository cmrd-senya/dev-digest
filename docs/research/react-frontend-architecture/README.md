# Research: React / frontend code organization

Groundwork for a future skill on how to lay out frontend code: where components
live, how to split them, where constants, utils/helpers and business logic go,
and import boundaries. Stack: Next.js 15 App Router, React 19, TanStack Query 5,
TypeScript, Tailwind 4.

- Research date: **2026-12-02**. Every source below was opened, not cited from memory.
- Detailed notes with quotes and takeaways for each source are in [`raw/`](raw/):
  - [01 Official docs](raw/01-official-docs.md): React, Next.js, TanStack Query, Tailwind, TypeScript
  - [02 Folder structure & architecture](raw/02-folder-structure.md): Bulletproof, FSD, Wieruch, Comeau, Dodds…
  - [03 Business logic, data layer, constants, utils](raw/03-business-logic-data-layer.md): Fowler, profy.dev, TkDodo, patterns.dev…
  - [04 Enforcement tooling + existing agent skills](raw/04-tooling-and-prior-art.md)
- Out of scope (already covered by the local `.claude/skills/react-best-practices`): component purity,
  derive-don't-store, hooks misuse, performance.

Credibility: **A** = official docs / library maintainer; **B** = respected author or widely adopted reference;
**C** = vendor or personal blog, use only alongside A/B.

## Sources

### Official (A)

| # | Source | Answers |
|---|---|---|
| 1 | [Thinking in React](https://react.dev/learn/thinking-in-react) | splitting, where state lives |
| 2 | [Your First Component](https://react.dev/learn/your-first-component) | never nest component definitions |
| 3 | [Importing and Exporting Components](https://react.dev/learn/importing-and-exporting-components) | files, default vs named exports |
| 4 | [Keeping Components Pure](https://react.dev/learn/keeping-components-pure) | logic outside render |
| 5 | [You Might Not Need an Effect](https://react.dev/learn/you-might-not-need-an-effect) | logic in handlers and plain functions |
| 6 | [Reusing Logic with Custom Hooks](https://react.dev/learn/reusing-logic-with-custom-hooks) | hook vs helper (`getX` vs `useX`) |
| 7 | [Choosing the State Structure](https://react.dev/learn/choosing-the-state-structure) | state shape |
| 8 | [Sharing State Between Components](https://react.dev/learn/sharing-state-between-components) | state owner |
| 9 | [Passing Data Deeply with Context](https://react.dev/learn/passing-data-deeply-with-context) | props → composition → context |
| 10 | [`'use client'`](https://react.dev/reference/rsc/use-client) / [`'use server'`](https://react.dev/reference/rsc/use-server) / [Server Components](https://react.dev/reference/rsc/server-components) | server/client boundary |
| 11 | [Rules of React](https://react.dev/reference/rules) | non-negotiable constraints |
| 12 | [File Structure FAQ (legacy)](https://legacy.reactjs.org/docs/faq-structure.html) | by feature vs by type, ≤3–4 levels, colocation |
| 13 | [Next.js: Project Structure](https://nextjs.org/docs/15/app/getting-started/project-structure) | `_folders`, `(groups)`, colocation strategies |
| 14 | [Next.js: Server and Client Components](https://nextjs.org/docs/app/getting-started/server-and-client-components) | `'use client'` on leaves, `server-only` |
| 15 | [Next.js: Fetching Data](https://nextjs.org/docs/app/getting-started/fetching-data) | where data is fetched |
| 16 | [Next.js 15: Updating Data](https://nextjs.org/docs/15/app/getting-started/updating-data) | where Server Actions live |
| 17 | [Next.js 15: Data Security](https://nextjs.org/docs/15/app/guides/data-security) | DAL / HTTP API, DTOs |
| 18 | [TanStack Query: Query Keys](https://tanstack.com/query/latest/docs/framework/react/guides/query-keys) | keys |
| 19 | [TanStack Query: Query Options](https://tanstack.com/query/latest/docs/framework/react/guides/query-options) | `queryOptions` factories |
| 20 | [TanStack Query: Advanced SSR](https://tanstack.com/query/v5/docs/framework/react/guides/advanced-ssr) | provider, prefetch + HydrationBoundary |
| 21 | [Tailwind: Managing duplication](https://tailwindcss.com/docs/styling-with-utility-classes) | when to extract a component |
| 22 | [TypeScript: Objects vs Enums](https://www.typescriptlang.org/docs/handbook/enums.html) | `as const` instead of enum |

### Library maintainers and respected authors (A/B)

| # | Source | Author | Answers |
|---|---|---|---|
| 23 | [Effective React Query Keys](https://tkdodo.eu/blog/effective-react-query-keys) | TkDodo (A) | key factory per feature, colocated |
| 24 | [The Query Options API](https://tkdodo.eu/blog/the-query-options-api) | TkDodo (A) | `queryOptions` instead of wrapper hooks |
| 25 | [React Query as a State Manager](https://tkdodo.eu/blog/react-query-as-a-state-manager) | TkDodo (A) | server state never copied into a store |
| 26 | [Leveraging the Query Function Context](https://tkdodo.eu/blog/leveraging-the-query-function-context) | TkDodo (A) | every queryFn input goes in the key |
| 27 | [Please Stop Using Barrel Files](https://tkdodo.eu/blog/please-stop-using-barrel-files) | TkDodo (A) | barrels |
| 28 | [The Vertical Codebase](https://tkdodo.eu/blog/the-vertical-codebase) | TkDodo (A) | by domain, not `components/hooks/utils` |
| 29 | [Bulletproof React: project structure](https://github.com/alan2207/bulletproof-react/blob/master/docs/project-structure.md) + [components](https://github.com/alan2207/bulletproof-react/blob/master/docs/components-and-styling.md), [API layer](https://github.com/alan2207/bulletproof-react/blob/master/docs/api-layer.md), [state](https://github.com/alan2207/bulletproof-react/blob/master/docs/state-management.md) | Alan Alickovic (B) | features/, one-way flow, API layer |
| 30 | [Feature-Sliced Design](https://feature-sliced.design/docs/get-started/overview): [layers](https://feature-sliced.design/docs/reference/layers), [public API](https://feature-sliced.design/docs/reference/public-api), [Next.js](https://feature-sliced.design/docs/guides/tech/with-nextjs), [v2.1 "pages first"](https://github.com/feature-sliced/documentation/releases/tag/v2.1) | FSD team (B) | layers, segments, import rules |
| 31 | [React Folder Structure in 5 Steps](https://www.robinwieruch.de/react-folder-structure/) | Robin Wieruch (B) | evolving structure, utils by concern |
| 32 | [Delightful React File/Directory Structure](https://www.joshwcomeau.com/react/file-structure/) | Josh Comeau (B) | helpers vs utils, constants.ts |
| 33 | [Colocation](https://kentcdodds.com/blog/colocation) | Kent C. Dodds (B) | colocation, tests next to code |
| 34 | [AHA Programming](https://kentcdodds.com/blog/aha-programming) | Kent C. Dodds (B) | when to extract an abstraction |
| 35 | [When to break up a component](https://kentcdodds.com/blog/when-to-break-up-a-component-into-multiple-components) | Kent C. Dodds (B) | when to split |
| 36 | [Application State Management with React](https://kentcdodds.com/blog/application-state-management-with-react) | Kent C. Dodds (B) | server cache vs UI state |
| 37 | [Modularizing React Applications](https://martinfowler.com/articles/modularizing-react-apps.html) | Juntao Qiu / martinfowler.com (B) | view / hooks / domain / gateway |
| 38 | [Headless Component](https://martinfowler.com/articles/headless-component.html) | Juntao Qiu (B) | behaviour in a hook, markup outside |
| 39 | [Path To A Clean(er) React Architecture](https://dev.to/jkettmann/series/27067) (series, profy.dev) | Johannes Kettmann (B) | API layer, DTOs, domain, use cases |
| 40 | [Screaming Architecture: evolution of a React folder structure](https://dev.to/profydev/screaming-architecture-evolution-of-a-react-folder-structure-4g25) | Johannes Kettmann (B) | by type → by feature |
| 41 | [Screaming Architecture](https://blog.cleancoder.com/uncle-bob/2011/09/30/Screaming-Architecture.html) | Robert C. Martin (B) | the structure should name the domain |
| 42 | [patterns.dev: Container/Presentational](https://www.patterns.dev/react/presentational-container-pattern), [Hooks](https://www.patterns.dev/react/hooks-pattern), [Compound](https://www.patterns.dev/react/compound-pattern) | Lydia Hallie, Addy Osmani (B) | hooks instead of containers, compound components |
| 43 | [react-file-structure.surge.sh](https://react-file-structure.surge.sh/) | linked to Dan Abramov (B) | "move files around until it feels right" |

### Tooling (A/B)

| # | Source | What it gives |
|---|---|---|
| 44 | [eslint-plugin-boundaries](https://github.com/javierbrea/eslint-plugin-boundaries) ([rules](https://www.jsboundaries.dev/docs/rules/)) | element types plus an allowlist of edges (v7: `boundaries/dependencies`) |
| 45 | [import/no-restricted-paths](https://github.com/import-js/eslint-plugin-import/blob/main/docs/rules/no-restricted-paths.md) | zones, one-way flow (the Bulletproof config) |
| 46 | [import/no-cycle](https://github.com/import-js/eslint-plugin-import/blob/main/docs/rules/no-cycle.md) | cycles (expensive) |
| 47 | [ESLint no-restricted-imports](https://eslint.org/docs/latest/rules/no-restricted-imports) | ban deep imports without a plugin |
| 48 | [dependency-cruiser](https://github.com/sverweij/dependency-cruiser) | CI check with capture groups, graphs |
| 49 | [Steiger](https://github.com/feature-sliced/steiger) | FSD linter (beta) |
| 50 | [How we optimized package imports in Next.js](https://vercel.com/blog/how-we-optimized-package-imports-in-next-js) | barrel numbers, `optimizePackageImports` |
| 51 | [The barrel file debacle](https://marvinh.dev/blog/speeding-up-javascript-ecosystem-part-7/) | Marvin Hagemeister: barrel cost in Vitest and dev |
| 52 | [eslint-plugin-no-barrel-files](https://github.com/art0rz/eslint-plugin-no-barrel-files) | ban new barrels, with an `allow` option |

### Prior-art skills (format and ideas)

| # | Source | What to borrow |
|---|---|---|
| 53 | [vercel-labs/agent-skills: react-best-practices](https://github.com/vercel-labs/agent-skills/tree/main/skills/react-best-practices) | rule-per-file format with `impact` and Incorrect/Correct |
| 54 | [vercel-labs/agent-skills: composition-patterns](https://github.com/vercel-labs/agent-skills/tree/main/skills/composition-patterns) | avoid boolean props, compound components |
| 55 | [pproenca/dot-skills: feature-arch](https://github.com/pproenca/dot-skills/tree/main/skills/.curated/feature-arch) | closest prior art: 43 rules, import matrix |
| 56 | [frontend-architecture (antigravity mirror)](https://github.com/sickn33/antigravity-awesome-skills/blob/main/skills/frontend-architecture/SKILL.md) | promotion ladder, server/client barrels |
| 57 | [flpbalada: project-structure](https://github.com/flpbalada/fb-skills/blob/main/skills/project-structure/SKILL.md) | fixed "placement decision" answer block |

### Lower credibility (C): only alongside A/B

| # | Source | Why it's here |
|---|---|---|
| 58 | [Makerkit: Next.js App Router Project Structure](https://makerkit.dev/blog/tutorials/nextjs-app-router-project-structure) | `_lib/*.service.ts`, thin Server Actions |
| 59 | [freeCodeCamp: Reusable Architecture for Large Next.js Apps](https://www.freecodecamp.org/news/reusable-architecture-for-large-nextjs-applications/) | "deleting a route deletes all its code" |
| 60 | [Don't write utils](https://dev.to/dglsparsons/don-t-write-utils-how-to-become-an-amazing-programmer-by-naming-carefully-m1m) | name modules by their contents |
| 61 | [awesome-cursorrules: nextjs-tanstack-query.mdc](https://github.com/PatrickJS/awesome-cursorrules) | the only useful file in the collection |

**Not verified, do not cite until checked:** Dan Abramov, "Presentational and Container Components" (Medium returned 403).

## Question → sources

| Question | Main sources | Consensus |
|---|---|---|
| Where do components live? | 12, 13, 29, 31, 32, 33, 28 | Colocate: a component sits next to its only consumer (`app/<route>/_components/`) and moves up to `components/` or a feature only on a second real use. |
| How should they be split? | 1, 2, 3, 35, 34, 29, 37, 42, 54 | One responsibility. Split for a concrete reason (reuse, tangled state, performance), not because the JSX is long. Never nest definitions. Compose with `children` instead of boolean props. |
| Where do constants go? | 22, 32, 28, 23 | Next to their consumer (`<Component>/constants.ts`, the feature's own file); app-wide only for tokens and config. `as const` instead of enum. Query keys go in a factory inside the feature. |
| What goes in utils/helpers? | 6, 32, 33, 60, 30, 28, 31 | Utils are generic and domain-free; helpers are project-specific. Default to keeping a helper next to its caller. A global `utils/` is a dumping ground, so name files by content (`format/date.ts`). A function that doesn't call hooks is a plain `getX`, not a `useX`. |
| Where does business logic live? | 4, 5, 37, 39, 17, 29, 30, 58 | Out of JSX: pure domain functions (testable without rendering), hooks as glue, components only render and wire events. The API layer maps DTOs to domain types. |
| Server state / data? | 15, 18–20, 23–26, 36, 29 | The React Query cache is the single source of truth; never copy it into `useState`. `queryOptions` factories colocated with the feature. Fetchers in the API layer, no `fetch` in components. |
| Server/client boundary? | 10, 14, 16, 17, 30 | `'use client'` on interactive leaves; `import 'server-only'`; providers are client components with `children`. |
| Barrels / `index.ts`? | 27, 29, 50, 51, 30, 32 | **Disputed.** See "Decisions to make". |
| How to enforce it? | 44–48, 52 | `no-restricted-imports` → `import/no-restricted-paths` → boundaries → dependency-cruiser in CI. |

## Decisions to make before writing the skill

> **Decided on 2026-12-02**: no barrels, light rules, a single SKILL.md. The rest
> followed from those choices: route colocation, `lib/hooks/<domain>.ts` with key
> factories, enforcement documented only. Result:
> [`.claude/skills/react-code-organization`](../../../.claude/skills/react-code-organization/SKILL.md),
> with the decision table in its README.md.

1. **Barrel files.** Evidence (TkDodo, Hagemeister, Vercel, Bulletproof's reversal) is against them. FSD and some skills want an `index.ts` per feature. `client/` currently has an `index.ts` in every component folder. Options: keep thin index files only at the component/feature root (no `export *`, nothing besides re-exports), or remove them.
2. **By feature or by route.** Today `client/` uses `app/<route>/_components/<Name>/` plus a global `components/` and `lib/hooks/`. Should we add `features/<domain>/` (Bulletproof/TkDodo vertical), or keep route colocation (Next docs, FSD v2.1 "pages first")?
3. **`lib/hooks/*` (all data hooks in one place)** vs query factories colocated with the domain (TkDodo). Also: `queryOptions` factories or wrapper hooks.
4. **The level of rigor:** a light rule set (colocate + promotion ladder + one-way flow) or full FSD/Clean Architecture. For an app this size the sources (FSD's own docs, Dodds) argue for light.
5. **Format of the skill:** a single SKILL.md, or rule-per-file like Vercel/pproenca. Do we also want a "placement decision" answer block (flpbalada)?
6. **Enforcement:** add ESLint boundary rules to `client/` now, or describe them in the skill only.

## The current `client/` convention, for reference

```
src/app/<route>/_components/<Name>/{Name.tsx, Name.test.tsx, index.ts, constants.ts, helpers.ts, styles.ts}
src/components/<kebab-name>/...        # shared across routes
src/lib/hooks/*.ts                     # every TanStack Query hook
src/lib/api.ts                         # single API client
```

It already follows the colocation rules (route `_components`, per-component `constants.ts` and `helpers.ts`, tests next to code; see sources 13, 32, 33). The open points are `index.ts` in every folder (decision 1) and data hooks kept centrally in `lib/hooks` (decision 3).
