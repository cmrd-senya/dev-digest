---
name: react-code-organization
description: "Where frontend code goes and how it is split in the DevDigest web app (Next.js 15 App Router, React 19, TanStack Query 5): placing components, constants, helpers/utils, hooks, business logic and data access; when to extract or move code; import rules (no barrel files). Use when creating or moving a component, hook, constant or helper under client/, deciding where new frontend code belongs, splitting a large component, or reviewing a frontend change for structure. Not for React correctness or performance (use react-best-practices) or Next.js APIs (use next-best-practices)."
---

# React code organization

Rules for where code lives in `client/` and how it is split. Light by design:
colocate, promote on second use, imports flow one way, no barrel files.
Sources and rationale are in [README.md](README.md).

## Principles

1. **Colocate.** Code lives next to its only consumer. Files that change together
   sit together, tests included.
2. **Promote on the second real consumer, not before.** A guess that something
   "will be reused" is not a consumer. Duplication is cheaper than the wrong
   abstraction.
3. **Imports flow one way:** shared code → route code. Shared code never imports
   from `src/app/**`, and a route never reaches into a sibling route's
   `_components`.
4. **No barrel files.** Import the file that defines the thing.
5. **Logic out of JSX.** Components render and wire events. Calculations,
   formatting, mapping and domain rules are plain functions; stateful logic is a hook.
6. **Consistency beats preference.** Follow the shape of the code around you. Do
   not restructure existing folders as a side effect of a feature change.

## Where things go

| Code | Location |
|---|---|
| Route entry | `src/app/<route>/page.tsx`: thin, composes `_components`, no logic |
| Component used by one route | `src/app/<route>/_components/<Name>/<Name>.tsx` |
| Component used by several routes under one parent | the closest common parent's `_components/` (e.g. `app/repos/[repoId]/pulls/_components/RunCostBadge`) |
| Component used across unrelated routes | `src/components/<kebab-name>/<Name>.tsx` |
| UI primitive (button, badge, toggle…) | `@devdigest/ui` (`src/vendor/ui`): check it first, never re-implement |
| Constants of one component | `<Name>/constants.ts` |
| Constants of one route | `src/app/<route>/constants.ts` (e.g. `pulls/constants.ts`) |
| App-wide constants (config, shared enums) | `src/lib/<concern>.ts`, named by concern, never `src/lib/constants.ts` |
| Pure helper of one component | `<Name>/helpers.ts` |
| Helper shared across routes | `src/lib/<concern>.ts` (e.g. `github-urls.ts`, `model-label.ts`) |
| Styles | `<Name>/styles.ts` (typed `CSSProperties`, CSS variables only) |
| Hook used by one component | the component file, or `<Name>/hooks.ts` once the file grows |
| Hook shared across components (non-data) | `src/components/<area>/hooks/use<Thing>.ts` or `src/lib/<concern>.ts` |
| Data hooks (TanStack Query) | `src/lib/hooks/<domain>.ts` (`core`, `agents`, `reviews`, `trace`, `repo-intel`) |
| HTTP | `src/lib/api.ts` only |
| API types | `@devdigest/shared` (`src/vendor/shared`): port from the server copy, never redefine |
| Strings | `messages/en/<namespace>.json` via `useTranslations` |
| Test | next to the file: `<Name>.test.tsx`, `helpers.test.ts` |

### Promotion ladder

```
inside the component file
  → <Name>/helpers.ts | constants.ts | hooks.ts
    → <route>/_components/<Name>/   (or <route>/helpers.ts, constants.ts)
      → closest common parent route's _components/
        → src/components/ (UI) or src/lib/<concern>.ts (logic)
```

Move one step at a time, and only when a second consumer exists at the new
level. When you move code, update every importer in the same change; never leave
a re-export behind at the old path.

## Components

**Folder shape** (reference: `src/app/agents/_components/AgentCard/`):

```
<Name>/
  <Name>.tsx         # component, named export
  <Name>.test.tsx
  helpers.ts         # only if needed
  constants.ts       # only if needed
  styles.ts          # only if needed
```

- Create only the files you need. An empty `helpers.ts` is noise.
- Folder and component use PascalCase under `_components/`; shared folders under
  `src/components/` use kebab-case (existing convention).
- Use named exports. Default exports only where Next requires them (`page`,
  `layout`, `loading`, `error`, `not-found`, `route`).
- Small private sub-components used only by this component may stay in
  `<Name>.tsx`. Give one its own folder inside `<Name>/` when it gets its own
  helpers, styles or test.

**When to split a component.** Split for a concrete reason:

- a part is needed somewhere else (reuse);
- state and handlers of two concerns are tangled, and separating them makes each
  readable;
- a part re-renders far more often than the rest (measured);
- the file is hard to navigate (roughly 200+ lines of JSX and logic).

Long JSX alone is not a reason. Do not extract a single-use wrapper with a one-line
body.

**How to split.**

- Never define a component inside another component.
- Prefer composition (`children`, slots) over passing more props. More than ~7
  props, or boolean flags that switch layout, signal two components in one.
- Interactive behaviour reused across different visuals → a headless hook
  (`useX` returns state + handlers) plus separate markup.
- Related parts sharing hidden state (tabs, menus) → compound components over
  context, not `cloneElement`.

## Constants

- Use `as const` objects or arrays plus a derived union, not TypeScript `enum`:
  ```ts
  export const SEVERITY_LEVELS = ["CRITICAL", "WARNING", "SUGGESTION"] as const;
  export type SeverityLevel = (typeof SEVERITY_LEVELS)[number];
  ```
- Values that come from an API contract (severity, status) are imported from
  `@devdigest/shared`, not re-typed locally.
- `UPPER_SNAKE_CASE` for module-level constants; document non-obvious ones with a
  one-line comment.
- Values several files must keep in sync (e.g. `COLUMN_KEYS` and `GRID` in
  `pulls/constants.ts`) live in one file together.
- User-facing text is never a constant: it goes in `messages/`.

## Helpers and utils

- A **helper** is project-specific and pure: it knows the domain (`visibleFindings`,
  `formatUsd`, `modelColor`). It stays next to its caller until a second consumer
  appears.
- A **util** is generic and domain-free (`encPath`, `clamp`). Most of these
  already exist in the platform or a dependency. Check before writing one.
- Name files by what they contain: `src/lib/github-urls.ts`, not `utils.ts`,
  `helpers.ts`, `common.ts` or `shared.ts` at a shared level. `helpers.ts` is only
  acceptable inside one component or route folder.
- A function that calls no hooks is a plain function (`getX`, `formatX`), never `useX`.
- Helpers are pure: no `fetch`, no React, no `window`. Give them a colocated test
  when they hold real logic.
- Before adding a formatter, search for an existing one (cost and tokens:
  `RunCostBadge` helpers; model labels: `src/lib/model-label.ts`).

## Business logic and data

**Layers, from the bottom up:**

1. `src/lib/api.ts`: the only place that knows HTTP.
2. `src/lib/hooks/<domain>.ts`: TanStack Query hooks. They own query keys,
   invalidation after mutations, and request-level mapping.
3. Helpers: pure domain rules (filtering, sorting, scoring display, grouping).
4. Components: call hooks, call helpers, render.

**Rules:**

- Components never call `fetch` or `api` directly.
- Server data lives only in the React Query cache. Never copy query data into
  `useState`, context or a store; derive from it during render.
- Call the hook where the data is needed instead of drilling query results
  through many levels. Identical keys are deduplicated.
- Domain rules (e.g. which findings are visible under a filter) are plain
  functions in `helpers.ts`, unit-tested without rendering. The component only
  passes state into them.
- A key used in more than one place (a query plus an invalidation, or two
  queries) is defined once, in a key factory at the top of its domain file:
  ```ts
  export const reviewKeys = {
    all: ["reviews"] as const,
    forPr: (prId: string) => [...reviewKeys.all, prId] as const,
  };
  ```
  Order keys from generic to specific so invalidation can target any level. Put
  every input of the `queryFn` into the key.
- When the same query is needed both in a hook and imperatively
  (`qc.prefetchQuery`, `qc.setQueryData`), define it with `queryOptions()` and
  reuse it in both places.
- A new domain gets a new `src/lib/hooks/<domain>.ts`. Do not grow `core.ts`.
- Errors: mutation and 5xx toasts are global (`src/lib/providers.tsx`). Do not
  add local error toasts.

## Server / client boundary

- `page.tsx` and layouts are Server Components unless they need interactivity.
  Put `"use client"` on the smallest interactive component, not on a whole tree.
- `"use client"` marks a module-graph boundary: everything that file imports goes
  into the client bundle.
- Providers are client components that take `children`, mounted as deep as possible.
- A module that must never reach the browser starts with `import "server-only"`.

## Imports

- Import the defining file directly:
  ```ts
  import { PRRow } from "./_components/PRRow/PRRow";
  import { usePrReviews } from "@/lib/hooks/reviews";
  ```
- **Do not create `index.ts` re-export files** and do not use `export *`. Barrels
  slow dev startup and Vitest (no tree-shaking there), hide circular imports, and
  let server-only code leak across the client boundary.
- **Exceptions:** the package entry points `@devdigest/ui` and `@devdigest/shared`
  are libraries and are always imported through their entry point, never from a
  file inside them.
- **Legacy:** existing `index.ts` files in component folders and
  `src/lib/hooks/index.ts` predate this rule. New code imports the source file
  (`@/lib/hooks/<domain>`, `.../<Name>/<Name>`), even when an `index.ts` is
  present. Remove an existing barrel only in a dedicated refactor that updates
  every importer, not as part of a feature change.
- Use relative imports inside a route subtree and the `@/` alias for anything in
  `src/lib` or `src/components`.
- A file in `src/components/` or `src/lib/` must not import from `src/app/**`. If
  it needs something from there, that thing must be promoted first.

## Placement decision

When asked where something goes, or before creating a file whose location is not
obvious, state the decision in this form:

```
Code:        <what it is>
Consumers:   <files that use it now>
Location:    <path>
Reason:      <rule from this skill>
Promote when: <the condition that would move it up>
```

## Review checklist

- [ ] New code sits at the narrowest level that covers its current consumers.
- [ ] No new `index.ts` or `export *`; imports point at the defining file.
- [ ] Nothing in `src/components` or `src/lib` imports from `src/app`.
- [ ] No sibling-route `_components` imports; shared parts were promoted instead.
- [ ] No `fetch`/`api` in components; server data is not copied into state.
- [ ] Query keys used in more than one place come from a key factory.
- [ ] Domain logic is in pure, tested helpers, not inline in JSX.
- [ ] No new shared `utils.ts` / `helpers.ts` / `constants.ts` catch-all file.
- [ ] Constants use `as const`, not `enum`; contract values come from `@devdigest/shared`.
- [ ] `page.tsx` stays thin; `"use client"` is on leaves.

## Enforcement (optional, not configured yet)

`client/` has no ESLint today, so these rules are reviewed by hand. If they need
to be enforced, the lightest setup is ESLint with `import/no-restricted-paths` for
one-way flow plus `eslint-plugin-no-barrel-files`:

```js
"import/no-restricted-paths": ["error", { zones: [
  { target: ["./src/components", "./src/lib"], from: "./src/app",
    message: "Shared code must not import route code. Promote it first." },
] }],
```
