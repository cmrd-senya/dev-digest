# 02. Folder structure & project architecture

> Research date: 2026-12-02. Every source was opened via WebFetch.
> profy.dev does not resolve over DNS, so Kettmann's article was read from his own dev.to cross-post.
> The FSD v2.1 blog post returned 404, so the GitHub release notes were used instead.

## Sources

1. **Bulletproof React: Project Structure**: https://github.com/alan2207/bulletproof-react/blob/master/docs/project-structure.md. Alan Alickovic, a living doc (~36k★). Credibility: high.
   - `src/app` (routes, provider, router) + shared `components/ hooks/ lib/ stores/ types/ utils/ config/` + `features/<name>/{api,components,hooks,stores,types,utils}`. Create only the subfolders a feature needs.
   - "Organize most of the code within the features folder."
   - No cross-feature imports: "compose different features at the application level."
   - One-way flow shared → features → app, enforced with ESLint `import/no-restricted-paths`.
   - No more barrels: "import the files directly" (tree shaking and performance).

2. **Bulletproof React: Components and Styling**: https://github.com/alan2207/bulletproof-react/blob/master/docs/components-and-styling.md
   - "Keep components, functions, styles, state, etc. as close as possible to where they are being used."
   - No nested render functions; extract a separate component instead.
   - Too many props: split the component or use composition (`children` or slots).
   - "Identify repetitions before creating the components to avoid wrong abstractions."
   - Wrap third-party components in your own adapters.

3. **Bulletproof React: API Layer**: https://github.com/alan2207/bulletproof-react/blob/master/docs/api-layer.md
   - One pre-configured API client (`lib/api-client.ts`).
   - No inline requests in components. Each request is a declaration: types/Zod + a fetcher + a React Query hook.
   - One file per query or mutation in `features/x/api/` (`get-discussions.ts`, `create-discussion.ts`).

4. **Bulletproof React: State Management**: https://github.com/alan2207/bulletproof-react/blob/master/docs/state-management.md
   - Five kinds of state: component, application, server cache, form, URL.
   - Component state stays local. Global state lives as close as possible to its consumers.
   - Server data belongs in React Query/SWR, not in a global store. Forms use a form library + Zod.

5. **Feature-Sliced Design: Overview**: https://feature-sliced.design/docs/get-started/overview. A formal methodology with a linter (Steiger). Credibility: high.
   - Layers: app → pages → widgets → features → entities → shared. Imports go only to lower layers; slices on one layer don't import each other.
   - Segments: `ui`, `api`, `model` (business logic), `lib` (helpers inside the slice), `config`.
   - If the current architecture works, "maybe it's not worth changing."

6. **FSD: Layers**: https://feature-sliced.design/docs/reference/layers
   - Entities are business nouns, features are user actions, widgets are large UI blocks.
   - A block used on one page belongs in that page.
   - "If there are too many features, the important ones are drowned out."
   - Shared segments: `api`, `ui`, `lib` (focused libraries with a README, **not** "helpers or utilities"), `config`, `routes`, `i18n`.
   - Name segments by purpose, not by type: not `components/`, `hooks/`, `types/`.

7. **FSD: Public API**: https://feature-sliced.design/docs/reference/public-api
   - A slice's `index.ts` is its contract. No `export *`.
   - Relative imports inside a slice, absolute ones between slices.
   - Large `shared/ui` barrels hurt tree-shaking, so use one index per component.
   - Cross-imports between slices only via `entities/A/@x/B`.

8. **FSD: Usage with Next.js**: https://feature-sliced.design/docs/guides/tech/with-nextjs
   - Next's `app/` stays at the root, the layers go in `src/`, and FSD's `app`/`pages` become `_app`/`_pages`.
   - `page.tsx` only re-exports: `export { ExamplePage as default, metadata } from '@/_pages/example'`.
   - `index.server.ts` for server-only exports.

9. **FSD v2.1 release notes ("pages first")**: https://github.com/feature-sliced/documentation/releases/tag/v2.1
   - "You do 'pages first' by keeping more code in pages."
   - Code that isn't reused stays in the page; shared code goes in Shared. FSD is moving towards colocation-first.

10. **Robin Wieruch, "React Folder Structure in 5 Steps"**: https://www.robinwieruch.de/react-folder-structure/ (updated 2026-05-05). Credibility: high.
    - Start with a single file. Extract on reuse or when the file gets heavy; extracting a single-use `ListItem` can "take it too far".
    - Folder per component (component, test, style, index), with at most two levels of nesting.
    - A hook used by one component stays with it; shared hooks go in `hooks/`. `utils/` is grouped by concern (`utils/format/date-time`). `lib/` wraps third-party code.
    - `features/<name>/`; code moves up once "two or more features need it". "Features don't import from each other."
    - kebab-case, `@/` alias. Barrels "are getting out of fashion".

11. **Josh W. Comeau, "Delightful React File/Directory Structure"**: https://www.joshwcomeau.com/react/file-structure/ (2022-03-15, upd. 2025-12-03). Credibility: high (but a personal convention).
    - A component folder holds sub-components, `X.helpers.ts`, `X.types.ts`, and an `index.ts` forwarder.
    - "Files can contain as many components as you'd like."
    - **Helpers** are project-specific (`src/helpers/category.helpers.ts`); **utils** are generic and portable (`src/utils.ts`).
    - A helper starts in the component folder and moves to `src/helpers` on its second use.
    - `src/constants.ts` holds app-wide values (tokens, breakpoints); component constants stay with the component.
    - He organizes by function, not by feature, because feature boundaries are blurry.

12. **Kent C. Dodds, "Colocation"**: https://kentcdodds.com/blog/colocation (2019-06-17). Credibility: high.
    - "Place code as close to where it's relevant as possible."
    - Tests sit next to the file; e2e tests live at the root.
    - Don't put helpers in a global `utils/` by default, because they outlive their callers.

13. **react-file-structure.surge.sh** ("move files around until it feels right"): https://react-file-structure.surge.sh/. Undated, links to a tweet by Dan Abramov.
    - Don't design the structure up front; refactor folders as the app grows.

14. **Johannes Kettmann (profy.dev), "Screaming Architecture: Evolution of a React folder structure"**: https://dev.to/profydev/screaming-architecture-evolution-of-a-react-folder-structure-4g25 (2022-02-25). Credibility: medium-high.
    - Evolution: by type → nesting → `pages/` → colocate hooks and contexts → by feature.
    - Global `hooks/` and `contexts/` are "potential dumping grounds".
    - "Only the things you export in your index files should be used in other parts of the app."
    - kebab-case (case sensitivity differs between macOS and Linux CI).

15. **Robert C. Martin, "Screaming Architecture"**: https://blog.cleancoder.com/uncle-bob/2011/09/30/Screaming-Architecture.html (2011-09-30).
    - The top-level structure should reveal the use cases, not the framework.
    - "Frameworks are tools to be used, not architectures to be conformed to."

16. **Next.js: Project structure**: https://nextjs.org/docs/app/getting-started/project-structure (see 01-official-docs.md).

17. **Makerkit, "Next.js App Router Project Structure: The Definitive Guide"**: https://makerkit.dev/blog/tutorials/nextjs-app-router-project-structure (the date in its metadata looks stale). Credibility: medium (vendor blog).
    - `_components/` for route UI; `_lib/` contains `*.loader.ts`, `*.actions.ts`, `*.service.ts`, `*.schema.ts`.
    - Promotion ladder: one route → `_components`; several routes → `components/`; several apps → `packages/`.
    - "Server Actions should be thin orchestration layers — validate input, call a service."
    - Avoid catch-all `utils.ts`, files over ~1,000 lines, and deep nesting.

18. **freeCodeCamp, "How to Build Reusable Architecture for Large Next.js Applications"**: https://www.freecodecamp.org/news/reusable-architecture-for-large-nextjs-applications/ (Abisoye Alli-Balogun, 2026-04-03). Credibility: medium.
    - "as close as possible to where it's used". Deleting a route should delete all of its code.
    - Move code up a level only when it gets a second consumer. "shared/ has zero knowledge of any feature."
    - Watch for `/components`, `/lib`, `/utils` turning into junk drawers.

## Agreement

- **Colocate first, move up on second use.** Nearly every source says this.
- **No premature abstractions.** Bulletproof, FSD, Dodds.
- **One-way dependencies:** shared → features → app/routes. Features don't import each other.
- **`utils/`, `helpers/`, `hooks/` become dumping grounds.** If they exist, split by concern or use utils (generic) vs helpers (project-specific).
- **Data access is declared, not inline.** Business logic lives in a service/model layer.
- **Shallow nesting and `@/` aliases.** Consistency beats the choice of any particular scheme.

## Disagreement

- **By feature or by type.** Most sources say by feature; Comeau organizes by function.
- **Barrels.** Bulletproof and Wieruch are against them. FSD, Kettmann and freeCodeCamp want a public `index.ts` per slice. Comeau uses a thin forwarder. Possible compromise: one index per feature, explicit named exports, no `export *`, no barrels in shared/ui.
- **How much structure.** FSD (6 layers) vs Bulletproof (3) vs Next and Abramov (unopinionated).
- **Where route-specific code lives in Next.** `app/<route>/_components` (Next docs, Makerkit), or `src/` with thin `page.tsx` files (FSD), or `features/` (Bulletproof).
- **Several components per file.** Comeau and Wieruch allow it.
