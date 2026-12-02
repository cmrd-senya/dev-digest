# 03. Separation of concerns, business logic, constants, utils, data layer

> Research date: 2026-12-02. Sources were opened via WebFetch.
> **Not opened (do not cite until verified):** Dan Abramov "Presentational and Container Components" (Medium 403, archive.org blocked).
> patterns.dev did not resolve over DNS. It was read through the official repo https://github.com/PatternsDev/skills (SKILL.md files generated from the patterns.dev pages, MIT).
> profy.dev did not resolve over DNS. It was read through the author's dev.to cross-posts.

## Martin Fowler site (high credibility)

1. **Modularizing React Applications with Established UI Patterns**: https://martinfowler.com/articles/modularizing-react-apps.html. Juntao Qiu, 2023-02-16.
   - React is a thin view layer. Separate the view from non-view logic.
   - State goes in custom hooks. Domain rules go in plain objects or classes with no UI imports.
   - Replace scattered `if (country === …)` checks with polymorphism (strategy objects).
   - Wrap remote access in a gateway. Move formatting into helpers outside the JSX.
   - Warning: don't split so far that the code becomes hard to follow.

2. **Headless Component**: https://martinfowler.com/articles/headless-component.html. Juntao Qiu, 2023-11-07.
   - A hook (`useDropdown`) owns state, keyboard handling and selection, and renders no markup.
   - Test the behaviour through the hook's API.
   - Use it only for complex behaviour that is reused across several visuals.

## profy.dev, "Path To A Clean(er) React Architecture" (Johannes Kettmann; medium-high)

Series index: https://dev.to/jkettmann/series/27067

3. **API Layer & Fetch Functions** (2024-04-26): https://profy.dev/article/react-architecture-api-layer-and-fetch-functions (read via https://dev.to/jkettmann/path-to-a-cleaner-react-architecture-api-layer-fetch-functions-4jin)
   - One shared API client. Typed fetch functions per resource (`src/api/user.ts` → `getUser(handle)`). Components never see HTTP details.
4. **API Layer & Data Transformations** (2024-05-10): https://dev.to/jkettmann/path-to-a-cleaner-react-architecture-api-layer-data-transformations-1go0
   - Fetch functions return the final domain shapes. Both unpacking responses and converting inputs happen in the API layer.
5. **Domain Entities & DTOs** (2024-05-24): https://dev.to/jkettmann/path-to-a-cleaner-react-architecture-domain-entities-dtos-3ja0
   - DTOs stay inside the API layer and are mapped to domain models at the boundary. Domain types go in `domain/`.
6. **Part 6 – Business Logic Separation** (2024-06-21): https://dev.to/jkettmann/path-to-a-cleaner-react-architecture-part-6-business-logic-separation-221g
   - Non-UI business logic becomes a use-case function (`application/`). Dependencies are passed as a parameter, and a thin hook injects them. Tests need no rendering.
7. **Part 7 – Domain Logic** (2024-07-05): https://profy.dev/article/react-architecture-domain-logic (read via https://dev.to/jkettmann/path-to-a-cleaner-react-architecture-part-7-domain-logic-lg)
   - Functions over entities go in `domain/<entity>/<entity>.ts` with a test, not in utils. Components call domain functions instead of inlining `.find()` and ternaries.
8. **Part 8 – React Query** (2024-07-19): https://dev.to/jkettmann/path-to-a-cleaner-react-architecture-part-8-how-does-react-query-fit-into-the-picture-1b99
   - Query hooks are a proxy to the service/API layer; there is no `fetch` in the `queryFn`. Key builders are exported from the query file.
   - The author calls the layer-first layout temporary, with feature folders planned.

## TkDodo / Dominik Dorfmeister (TanStack Query maintainer; high credibility)

9. **Effective React Query Keys**: https://tkdodo.eu/blog/effective-react-query-keys (2021, upd. 2022)
   - Keys sit next to the queries in the feature (`features/todos/queries.ts`). One key factory per feature, ordered from generic to specific. Export only the hooks or options.
10. **Leveraging the Query Function Context**: https://tkdodo.eu/blog/leveraging-the-query-function-context (2021, upd. 2023)
    - Every input to the `queryFn` belongs in the key. Read inputs from `queryKey` instead of using a closure.
11. **React Query as a State Manager**: https://tkdodo.eu/blog/react-query-as-a-state-manager (date not captured)
    - The cache is the single source of truth for server state. Never copy it into `useState` or Zustand. Tune with `staleTime`. Call the query where the data is needed instead of prop-drilling it.
12. **The Query Options API**: https://tkdodo.eu/blog/the-query-options-api (2024-01-17, v5)
    - `queryOptions` is defined once and reused in `useQuery`, `useSuspenseQuery`, `prefetchQuery` and `getQueryData`.
    - Write a custom hook only when it adds logic. "Separating QueryKey from QueryFunction was a mistake."
13. **Please Stop Using Barrel Files**: https://tkdodo.eu/blog/please-stop-using-barrel-files (2024-07-26)
    - No barrels in application code (the exception is a library's entry point). Barrels cause cycles, so add `import/no-cycle`.
    - In a Next app: 11k+ modules, a 68% reduction after removing them. A single constant in a barrel breaks `optimizePackageImports`.
14. **The Vertical Codebase**: https://tkdodo.eu/blog/the-vertical-codebase (2026-04-13)
    - Group by domain (`src/widgets/`), not by horizontal `components/ hooks/ utils/ types/` folders.
    - Feature utils and constants live in their vertical. Shared non-domain code becomes its own vertical (`design-system/`).
    - Colocation alone does not decouple code; enforce it with `exports` or `eslint-plugin-boundaries`.

## Kent C. Dodds (high credibility)

15. **Application State Management with React**: https://kentcdodds.com/blog/application-state-management-with-react (2020-07-21)
    - "Server cache has inherently different problems from UI state." State stays close to where it is used; lift it minimally; use several small contexts.
16. **AHA Programming**: https://kentcdodds.com/blog/aha-programming (2020-06-22)
    - Avoid hasty abstractions; duplication beats the wrong abstraction. Extract once the shape is clear (around the third repetition).
17. **When to break up a component into multiple components**: https://kentcdodds.com/blog/when-to-break-up-a-component-into-multiple-components (2019-07-19)
    - Split only for a concrete problem: performance, reuse, or tangled state. Long JSX alone is not a reason.
18. **Colocation**: https://kentcdodds.com/blog/colocation (2019-06-17). See 02.

## Patterns.dev (read via https://github.com/PatternsDev/skills, MIT)

19. **Container/Presentational**: https://www.patterns.dev/react/presentational-container-pattern
    - "In many cases, the Container/Presentational pattern can be replaced with React Hooks." Presentational components stay pure. Overkill in small apps.
20. **Hooks Pattern**: https://www.patterns.dev/react/hooks-pattern
    - Stateful logic goes in `use*` hooks; components compose hooks and render.
21. **Compound Pattern**: https://www.patterns.dev/react/compound-pattern
    - Use it for tabs, menus and selects with shared hidden state. Implement through context, not `cloneElement`. Skip it when there is no shared state.

## Constants, utils/helpers, enums

22. **TypeScript Handbook: Objects vs Enums**: https://www.typescriptlang.org/docs/handbook/enums.html (official). Prefer `as const` objects over enums.
23. **Josh Comeau, File Structure**: https://joshwcomeau.com/react/file-structure/. The clearest helpers vs utils split; constants are app-wide or component-level (see 02).
24. **Douglas Parsons, "Don't write utils"**: https://dev.to/dglsparsons/don-t-write-utils-how-to-become-an-amazing-programmer-by-naming-carefully-m1m (2020-12-01). Credibility: **lower** (personal blog, well argued).
    - Don't name modules `utils`, `shared` or `common`. Name them for what they contain (`date-format.ts`).
25. **Constants placement roundup**: no individual page was opened, so this is **not cited**. The consensus `features/<x>/constants.ts`, moved up once there is a second consumer, is backed by #14, #18 and #23.

## Agreement

- Business logic stays out of JSX: pure domain functions, hooks as glue, components render.
- Server state is a separate category owned by the React Query cache; never mirror it.
- The data-access boundary sits below React: a client plus typed fetchers, with DTO mapping in that layer.
- Colocate by feature; share only once there is a second consumer. A generic `utils/` is a smell.
- Don't split or abstract prematurely.
- Hooks have replaced container components.

## Disagreement

- **Custom query hooks or `queryOptions`.** The newer TkDodo advice (2024): `queryOptions` factories, with hooks only when they add logic.
- **Layer-first (Kettmann) or vertical (TkDodo).**
- **Barrels.** Comeau uses index redirects; TkDodo says no barrels at all.
- **Is a `utils` folder acceptable?** Compromise: only domain-free utilities with descriptive file names.
- **How much architecture.** Clean Architecture (Kettmann) is heavier than colocate + AHA (Dodds); scale to app size.
- **Enums or `as const`.** The handbook leans to `as const`. The nuances (numeric values, reverse mapping) come only from unverified snippets.
