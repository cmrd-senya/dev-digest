# client (`@devdigest/web`)

Conventions for code under `client/`. The route map and the API each page uses are in
`README.md` in this folder: read it before adding a page.

## Data

- Components never call `fetch`. All requests go through `api` / `apiFetch` in
  `src/lib/api.ts`, wrapped in a TanStack Query hook in `src/lib/hooks/`.
- After a mutation, invalidate the affected query keys in the hook's `onSuccess`.
- Do not add error toasts for requests: `src/lib/providers.tsx` already toasts every
  mutation error and every network / 5xx query error. A 4xx on a query is expected to
  render as an inline empty or error state.
- Live run progress comes from SSE (`useRunEvents`), not polling.
- Types for API data come from `@devdigest/shared`, which here resolves to
  `src/vendor/shared`. That copy is maintained separately from the server's; if a
  type is missing, port it from `server/src/vendor/shared` rather than redefining it.

## Components

- `src/app/**/page.tsx` stays thin. Feature logic goes in a colocated
  `_components/<Name>/` folder: `<Name>.tsx`, `<Name>.test.tsx`, plus
  `helpers.ts` / `constants.ts` / `styles.ts` as needed. Follow
  `src/app/agents/_components/AgentCard/` as the reference shape.
- No barrel files: do not add `index.ts` re-exports or `export *`. Import the
  defining file (`./_components/PRRow/PRRow`, `@/lib/hooks/reviews`). Existing
  `index.ts` files are legacy; remove them only in a dedicated refactor. Where code
  goes and when to move it: the `react-code-organization` skill.
- Import UI only from the `@devdigest/ui` barrel, never from a file inside
  `src/vendor/ui/`. Check the barrel for an existing primitive before writing one.
- Styles are typed `CSSProperties` objects in `styles.ts` that use the CSS variables
  from the design system (`var(--border)`, `var(--accent)`), so both themes work. Do
  not hardcode colors.
- Every user-facing string goes through `useTranslations("<namespace>")`, with the
  text in `messages/en/<namespace>.json`.

## Tests

- Vitest + jsdom with `fetch` mocked: tests need no API and no browser.
- A component test sits next to its component. Real browser journeys belong in `e2e/`.

## Gotchas

- `pnpm dev` pins port 3000. `scripts/dev.sh` instead starts Next on `WEB_PORT` from
  `server/.env`, and the API only accepts that origin. A mismatch shows up as 403
  `forbidden_origin` or "Cannot reach the DevDigest engine".
- `NEXT_PUBLIC_API_BASE` is inlined at build time; restart the dev server after changing it.
- `messages/en/` has namespaces for screens that do not exist yet (later milestones).
  An unused namespace there is not dead code.
