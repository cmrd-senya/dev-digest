# react-code-organization: sources

Where each rule in [SKILL.md](SKILL.md) comes from. Every source was opened during
research on 2026-12-02. Full notes, quotes and the sources not used here are in
[`docs/research/react-frontend-architecture/`](../../../docs/research/react-frontend-architecture/README.md).

## Decisions

Made on 2026-12-02, choosing between options the sources disagree on:

| Decision | Chosen | Rejected | Why |
|---|---|---|---|
| Barrel files | none in app code; package entry points (`@devdigest/ui`, `@devdigest/shared`) only | `index.ts` per component/feature (FSD, Comeau) | measured dev/test slowdowns, cycles, server/client leaks; Bulletproof React reversed its own advice |
| Level of structure | light: colocation + promotion ladder + one-way imports | Feature-Sliced Design, Clean Architecture layers | app size; FSD itself says not to adopt it if the current structure works |
| Grouping | by route (`app/<route>/_components`), promoted to `src/components` / `src/lib` | top-level `features/<domain>/` | matches Next.js docs and FSD v2.1 "pages first"; matches existing code |
| Data hooks | stay in `src/lib/hooks/<domain>.ts`, key factories per domain | query files colocated per feature (TkDodo) | already split by domain; keeps `client/CLAUDE.md` rule |
| Format | one `SKILL.md` | rule-per-file (Vercel, pproenca) | the rule set is small |
| Enforcement | documented, not configured | ESLint boundaries now | `client/` has no ESLint |

## Sources by section

### Principles, colocation, promotion
- Kent C. Dodds, [Colocation](https://kentcdodds.com/blog/colocation) (2019)
- Kent C. Dodds, [AHA Programming](https://kentcdodds.com/blog/aha-programming) (2020)
- React legacy docs, [File Structure FAQ](https://legacy.reactjs.org/docs/faq-structure.html)
- Next.js 15, [Project Structure and Organization](https://nextjs.org/docs/15/app/getting-started/project-structure)
- Feature-Sliced Design, [v2.1 "pages first"](https://github.com/feature-sliced/documentation/releases/tag/v2.1)
- Robin Wieruch, [React Folder Structure in 5 Steps](https://www.robinwieruch.de/react-folder-structure/) (2026)
- TkDodo, [The Vertical Codebase](https://tkdodo.eu/blog/the-vertical-codebase) (2026)
- [frontend-architecture skill](https://github.com/sickn33/antigravity-awesome-skills/blob/main/skills/frontend-architecture/SKILL.md): promotion ladder

### One-way imports
- Bulletproof React, [Project Structure](https://github.com/alan2207/bulletproof-react/blob/master/docs/project-structure.md)
- Feature-Sliced Design, [Layers](https://feature-sliced.design/docs/reference/layers)
- eslint-plugin-import, [no-restricted-paths](https://github.com/import-js/eslint-plugin-import/blob/main/docs/rules/no-restricted-paths.md)

### Components
- React, [Thinking in React](https://react.dev/learn/thinking-in-react), [Your First Component](https://react.dev/learn/your-first-component), [Importing and Exporting Components](https://react.dev/learn/importing-and-exporting-components)
- Kent C. Dodds, [When to break up a component into multiple components](https://kentcdodds.com/blog/when-to-break-up-a-component-into-multiple-components) (2019)
- Bulletproof React, [Components and Styling](https://github.com/alan2207/bulletproof-react/blob/master/docs/components-and-styling.md)
- Josh W. Comeau, [Delightful React File/Directory Structure](https://www.joshwcomeau.com/react/file-structure/) (upd. 2025)
- Juntao Qiu, [Headless Component](https://martinfowler.com/articles/headless-component.html) (2023)
- patterns.dev, [Compound Pattern](https://www.patterns.dev/react/compound-pattern), [Hooks Pattern](https://www.patterns.dev/react/hooks-pattern)
- Vercel, [composition-patterns skill](https://github.com/vercel-labs/agent-skills/tree/main/skills/composition-patterns)

### Constants
- TypeScript Handbook, [Objects vs Enums](https://www.typescriptlang.org/docs/handbook/enums.html)
- Josh W. Comeau, [File structure](https://www.joshwcomeau.com/react/file-structure/): app-wide vs component constants

### Helpers and utils
- Josh W. Comeau, [File structure](https://www.joshwcomeau.com/react/file-structure/): helpers vs utils
- React, [Reusing Logic with Custom Hooks](https://react.dev/learn/reusing-logic-with-custom-hooks): "Functions that don't call Hooks don't need to be Hooks"
- Feature-Sliced Design, [Layers → Shared/lib](https://feature-sliced.design/docs/reference/layers): no "helpers or utilities" dumping ground
- Douglas Parsons, [Don't write utils](https://dev.to/dglsparsons/don-t-write-utils-how-to-become-an-amazing-programmer-by-naming-carefully-m1m) (lower credibility)

### Business logic and data
- Juntao Qiu, [Modularizing React Applications with Established UI Patterns](https://martinfowler.com/articles/modularizing-react-apps.html) (2023)
- Johannes Kettmann, [Path To A Clean(er) React Architecture](https://dev.to/jkettmann/series/27067) (2024)
- React, [Keeping Components Pure](https://react.dev/learn/keeping-components-pure), [You Might Not Need an Effect](https://react.dev/learn/you-might-not-need-an-effect)
- Kent C. Dodds, [Application State Management with React](https://kentcdodds.com/blog/application-state-management-with-react) (2020)
- TkDodo, [Effective React Query Keys](https://tkdodo.eu/blog/effective-react-query-keys), [The Query Options API](https://tkdodo.eu/blog/the-query-options-api), [React Query as a State Manager](https://tkdodo.eu/blog/react-query-as-a-state-manager), [Leveraging the Query Function Context](https://tkdodo.eu/blog/leveraging-the-query-function-context)
- TanStack Query, [Query Keys](https://tanstack.com/query/latest/docs/framework/react/guides/query-keys), [Query Options](https://tanstack.com/query/latest/docs/framework/react/guides/query-options)
- Bulletproof React, [API Layer](https://github.com/alan2207/bulletproof-react/blob/master/docs/api-layer.md), [State Management](https://github.com/alan2207/bulletproof-react/blob/master/docs/state-management.md)

### Server / client boundary
- React, [`'use client'`](https://react.dev/reference/rsc/use-client), [Server Components](https://react.dev/reference/rsc/server-components)
- Next.js, [Server and Client Components](https://nextjs.org/docs/app/getting-started/server-and-client-components)

### Imports and barrel files
- TkDodo, [Please Stop Using Barrel Files](https://tkdodo.eu/blog/please-stop-using-barrel-files) (2024)
- Marvin Hagemeister, [The barrel file debacle](https://marvinh.dev/blog/speeding-up-javascript-ecosystem-part-7/) (2023)
- Vercel, [How we optimized package imports in Next.js](https://vercel.com/blog/how-we-optimized-package-imports-in-next-js) (2023)
- Bulletproof React, [Project Structure](https://github.com/alan2207/bulletproof-react/blob/master/docs/project-structure.md): reversed its barrel advice
- [eslint-plugin-no-barrel-files](https://github.com/art0rz/eslint-plugin-no-barrel-files)

### Placement decision block
- flpbalada, [project-structure skill](https://github.com/flpbalada/fb-skills/blob/main/skills/project-structure/SKILL.md)
