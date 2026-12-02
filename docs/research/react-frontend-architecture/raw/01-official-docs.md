# 01. Official / primary sources (React, Next.js, TanStack Query, Tailwind, TypeScript)

> Research date: 2026-12-02. Every URL was opened via WebFetch.
> Removed (404): `nextjs.org/docs/app/getting-started/updating-data` (moved to `/mutating-data` in v16), `tanstack.com/.../community/tkdodos-blog`.
> react.dev pages show no update date.

**Version warning.** The unversioned nextjs.org pages now document **Next 16** (`proxy.ts`, Cache Components, `updateTag`). For Next 15, cite `nextjs.org/docs/15/...`.

---

## React (react.dev, Meta / React team)

1. **Thinking in React**: https://react.dev/learn/thinking-in-react. Covers: how to split components, naming, where state lives.
   - "a component should ideally only be concerned with one thing. If it ends up growing, it should be decomposed into smaller subcomponents."
   - "Separate your UI into components, where each component matches one piece of your data model." Name components after the designer's layers.
   - Don't split early: the table header stays inline until it grows.
   - Minimal state: "compute everything else on-demand." Data is not state if it never changes, comes from props, or "can be computed".
   - State goes in the closest common parent; if none fits, create a new parent. Pass setters down as `onXChange` props.

2. **Your First Component**: https://react.dev/learn/your-first-component. Covers: naming, splitting.
   - Component names start with a capital letter.
   - "you must never nest their definitions". Nesting "is very slow and causes bugs". Define everything at the top level.

3. **Importing and Exporting Components**: https://react.dev/learn/importing-and-exporting-components. Covers: files, exports, naming.
   - Move components into their own files as nesting grows. A helper used only in one file can stay there unexported.
   - Default export for a single component per file, named exports for several. Don't mix styles in one file.
   - "always give meaningful names to your component functions and the files that contain them".

4. **Keeping Components Pure**: https://react.dev/learn/keeping-components-pure. Covers: business logic, helpers.
   - Same inputs → same JSX. Never mutate preexisting values during render.
   - Mutating objects created during the same render is OK.
   - Side effects go in event handlers first; `useEffect` is the last resort.

5. **You Might Not Need an Effect**: https://react.dev/learn/you-might-not-need-an-effect. Covers: business logic, data fetching.
   - "If you can calculate something during render, you don't need an Effect." `useMemo` only for measured expensive work.
   - Reset state with `key`. Store an ID and derive the object from it.
   - Logic from an interaction goes in event handlers. Logic shared between handlers goes in a plain function. Don't chain Effects.
   - "Pass data down, not up." For external stores use `useSyncExternalStore`.
   - "Prefer framework data fetching. Otherwise, move fetching into a custom Hook."

6. **Reusing Logic with Custom Hooks**: https://react.dev/learn/reusing-logic-with-custom-hooks. Covers: hooks vs utils, naming.
   - `use` + capital letter. "Functions that don't *call* Hooks don't need to *be* Hooks". A pure helper is `getSorted()`, not `useSorted()`.
   - Hooks share *stateful logic*, not *state itself*.
   - "Some duplication is fine." Don't wrap a single `useState`.
   - Hooks should target concrete use cases (`useChatRoom`, `useMediaQuery`). Avoid `useMount`/`useEffectOnce`.
   - "Whenever you write an Effect, consider whether it would be clearer to also wrap it in a custom Hook."

7. **Choosing the State Structure**: https://react.dev/learn/choosing-the-state-structure. Covers: state, business logic.
   - Five principles: group related state; avoid contradictions; avoid redundancy; avoid duplication; avoid deep nesting.
   - Don't mirror props into state; name deliberately unsynced props `initialX`/`defaultX`.

8. **Sharing State Between Components**: https://react.dev/learn/sharing-state-between-components. Covers: where state lives.
   - Every piece of state has one "owner" component (single source of truth per piece, not one global store).
   - Lift to the closest common parent; controlled vs uncontrolled.

9. **Passing Data Deeply with Context**: https://react.dev/learn/passing-data-deeply-with-context. Covers: prop drilling vs context.
   - Before context: pass props, then extract components and pass JSX through `children`.
   - Context fits theme, current account, routing, reducer + context.
   - Each context in its own module (`LevelContext.js`).

10. **`'use client'`**: https://react.dev/reference/rsc/use-client. Covers: the server/client boundary.
    - The directive marks a boundary in the module dependency tree, not the render tree. Everything the file imports becomes client code.
    - It must be the first statement. Props crossing the boundary must be serializable.
    - Components with no server-only or client-only features can stay unmarked.

11. **`'use server'`**: https://react.dev/reference/rsc/use-server. Covers: where mutations live.
    - It marks Server Functions, not Server Components. Client code imports them from a module with a file-level `'use server'`.
    - Arguments are untrusted input; re-authorize in every function.
    - "not recommended for data fetching"; use for mutations only.

12. **Server Components**: https://react.dev/reference/rsc/server-components.
    - "There is no directive for Server Components."
    - async/await in render; promise → prop → `use()` inside `<Suspense>`.
    - A Server Component can't create context, but it can render a provider from a client module.

13. **Rules of React**: https://react.dev/reference/rules.
    - Purity and idempotence; props/state/hook values are immutable.
    - Never call component functions directly; never pass hooks as values.
    - Hooks only at the top level. Enforce with Strict Mode and `eslint-plugin-react-hooks`.

14. **File Structure FAQ (legacy)**: https://legacy.reactjs.org/docs/faq-structure.html. Covers: folder layout, colocation.
    - Two accepted layouts: by feature/route or by file type. Atomic Design is an example, not a rule.
    - "maximum of three or four nested folders".
    - "don't spend more than five minutes on choosing a file structure".
    - "keep files that often change together close to each other."

## Next.js (nextjs.org, Vercel)

15. **Project Structure and Organization**: https://nextjs.org/docs/app/getting-started/project-structure (v15: `/docs/15/...`).
    - "Next.js is **unopinionated**". Pick a strategy and "be consistent across the project".
    - Colocation is safe: only `page`/`route` make a route public.
    - `_folder` = private folder (`app/blog/_components/Post.tsx`, `app/blog/_lib/data.ts`).
    - `(group)` = route group; organizes without changing the URL.
    - `src/`; three strategies: outside `app`, top-level inside `app`, or split by feature/route. `components`/`lib` have "no special framework significance".

16. **Server and Client Components**: https://nextjs.org/docs/app/getting-started/server-and-client-components.
    - Server Components are the default. Put `'use client'` on the small interactive leaf.
    - Pass only the fields the client needs.
    - Server Components can be passed as `children` to client components.
    - Providers are client files with `children`, rendered "as deep as possible".
    - Wrap client-only third-party components in your own `'use client'` file.
    - `server-only` / `client-only` turn accidental imports into a build error.

17. **Fetching Data**: https://nextjs.org/docs/app/getting-started/fetching-data.
    - Fetch in the component that needs the data (memoized `fetch`). DB/ORM access goes through `React.cache`.
    - `loading.js` / `<Suspense>`, `Promise.all` against waterfalls.
    - Client: `use()` with a promise, or React Query/SWR.
    - "Keep the preload function next to the component that consumes the data."

18. **Updating Data (v15)**: https://nextjs.org/docs/15/app/getting-started/updating-data.
    - Server Functions go in `app/actions.ts` / `app/lib/actions.ts`, or inline in a Server Component.
    - A client imports them from a file-level `'use server'` module, or receives one as a prop (`...Action` suffix).
    - `useActionState`; `revalidatePath`/`revalidateTag` before `redirect`.

19. **Data Security (v15)**: https://nextjs.org/docs/15/app/guides/data-security.
    - Three approaches: HTTP API, Data Access Layer, component-level (prototypes only). Don't mix them.
    - The DAL is server-only and returns minimal DTOs; "only the Data Access Layer should access `process.env`".
    - A Server Action is a public endpoint: validate input and re-authorize.
    - Client Component props should not accept broad types.

## TanStack Query (v5)

20. **Query Keys**: https://tanstack.com/query/latest/docs/framework/react/guides/query-keys.
    - Keys are serializable arrays; every variable the `queryFn` uses goes into the key.
    - Links to TkDodo's *Effective React Query Keys* and `query-key-factory`.

21. **Query Options**: https://tanstack.com/query/latest/docs/framework/react/guides/query-options.
    - `queryOptions` colocates `queryKey` + `queryFn` with type inference.
    - Factories like `groupOptions(id)` are reused in `useQuery`, `useSuspenseQuery`, `queryClient.*`.
    - Override per call with `...options, select`.

22. **Advanced SSR (App Router)**: https://tanstack.com/query/v5/docs/framework/react/guides/advanced-ssr.
    - `app/providers.tsx` with `'use client'`; `getQueryClient()` creates one client per request on the server and a singleton in the browser.
    - `staleTime` > 0. Prefetch in a Server Component plus `HydrationBoundary`.
    - For new RSC apps, "avoid bringing in React Query until you actually need it."

23. **Effective React Query Keys** (TkDodo, maintainer): https://tkdodo.eu/blog/effective-react-query-keys (2021, updated 2022).
    - Not a global `utils/queryKeys.ts`; put `queries.ts` in the feature folder.
    - One key factory per feature, from generic to specific.
    - "I usually only export custom hooks".

## Other official sources

24. **Tailwind: Managing duplication**: https://tailwindcss.com/docs/styling-with-utility-classes (v4).
    - Repeated classes are fine. Use loops, multi-cursor editing, then a component.
    - Extract a component when styles are reused across files. `@layer components` is for a single element.

25. **TypeScript Handbook: Objects vs Enums**: https://www.typescriptlang.org/docs/handbook/enums.html.
    - "you may not need an enum when an object with `as const` could suffice".
    - Get the union with `typeof O[keyof typeof O]`. Avoid const enums with `isolatedModules`.

---

## Conflicts

- **Props vs fetch-where-needed.** react.dev says "pass data down". Next says fetch in the component that needs the data, which applies only to Server Components.
- **DB access in a component.** Next's Fetching Data examples do it, but Data Security calls it prototype-only. DevDigest uses an HTTP API (Fastify).
- **React Query vs RSC.** TanStack says don't add it until needed. It is justified for a client fetching from a separate REST API.
- **`'use server'` in a function vs in the file.** For imports from client code, only a file-level directive works.
- **Default vs named exports.** react.dev is neutral. Next requires default exports for special files. Feature code can use named exports.
- **Hook naming.** No `use` prefix without hooks. TkDodo exports only the hooks. These agree.
- **Folder layout.** Neither React nor Next prescribes one; both say colocation and consistency.
- **Doc versions.** Pin `/docs/15/`.
