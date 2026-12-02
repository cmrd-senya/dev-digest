# 04. Tooling that enforces structure + existing agent skills (prior art)

> Research date: 2026-12-02. Sources were opened via WebFetch or `gh api`. Two eslint-plugin-import pages were read as raw markdown through `gh`.

## (A) Tooling

- **eslint-plugin-boundaries**: https://github.com/javierbrea/eslint-plugin-boundaries, https://www.jsboundaries.dev/docs/rules/ (Javier Brea; v7.4.5, 2026-11-25)
  - Current rules: `boundaries/dependencies`, `no-unknown-files`, `no-unknown-dependencies`, `no-ignored-dependencies`. The old `element-types`, `entry-point`, `external` and `no-private` are **deprecated** and folded into `boundaries/dependencies`; don't cite them.
  - The recommended posture is `default: "disallow"` plus an allowlist. Playground: jsboundaries.dev/playground.
  ```js
  settings: { "boundaries/elements": [
    { type: "helper", pattern: "helpers/*" },
    { type: "component", pattern: "components/*/*" },
    { type: "module", pattern: "modules/*" } ] }
  "boundaries/dependencies": [2, { default: "disallow", policies: [
    { from: { element: { type: "component" } }, allow: { to: { element: { type: "helper" } } } },
    { from: { element: { type: "module" } }, allow: { to: { element: { types: ["component","helper"] } } } } ] }]
  ```

- **eslint-plugin-import `no-restricted-paths`**: https://github.com/import-js/eslint-plugin-import/blob/main/docs/rules/no-restricted-paths.md (v2.32.0, 2025-06-20)
  - `zones: [{ target, from, except?, message? }]`. Matches resolved paths, so aliases are covered too.
  - Bulletproof cross-feature ban: `{ target: './src/features/auth', from: './src/features', except: ['./auth'] }` (one zone per feature, because there are no capture groups).
  - One-way flow: `{ target: ['./src/components','./src/hooks','./src/lib','./src/types','./src/utils'], from: ['./src/features','./src/app'] }`.

- **eslint-plugin-import `no-cycle`**: https://github.com/import-js/eslint-plugin-import/blob/main/docs/rules/no-cycle.md
  - "comparatively computationally expensive". An alternative is dependency-cruiser in CI.

- **ESLint `no-restricted-imports`**: https://eslint.org/docs/latest/rules/no-restricted-imports
  - Needs no plugin. `patterns` with `group`/`regex`, `importNames`, `allowTypeImports`.
  - Gotcha: put negations last, and you can't re-include a file whose parent is excluded.
  - Use it to ban deep imports like `@/features/*/*`.

- **Steiger (FSD linter)**: https://github.com/feature-sliced/steiger (v0.10.0, 2026-11-09, beta)
  - `npx steiger ./src`; rules `fsd/public-api`, `fsd/forbidden-imports`, `fsd/insignificant-slice`. Worth it only with full FSD.

- **dependency-cruiser**: https://github.com/sverweij/dependency-cruiser (v18.9.0, 2026-11-22)
  - `npx dependency-cruiser --init`, `npx depcruise src`. Rules for no-circular and no-orphans; draws graphs (mermaid, dot).
  - Capture groups: `"from": { "path": "^src/features/([^/]+)/.+" }` with `$1` in `to.pathNot` gives one rule for "features can't import each other".

- **Next.js `server-only` / `client-only`**: https://nextjs.org/docs/app/getting-started/server-and-client-components ("Preventing environment poisoning")
  - `import 'server-only'` causes a build error when a module is imported from client code. Next ships the types.

- **Vercel, "How we optimized package imports in Next.js"**: https://vercel.com/blog/how-we-optimized-package-imports-in-next-js (Shu Ding, 2023-10-13)
  - `@material-ui/icons`: 10.2s/11,738 modules → 2.9s/632. Builds ~28% faster, cold starts up to 40% faster.
  - `optimizePackageImports` fixes **third-party** barrels; it does not justify barrels inside the app.

- **Marvin Hagemeister, "The barrel file debacle"**: https://marvinh.dev/blog/speeding-up-javascript-ecosystem-part-7/ (2023-10-08)
  - 1k modules take 0.31s, 10k take 3.12s, 50k take 48.44s. Test runners (Vitest) have no tree-shaking. Removing barrels gave 60–80% speedups.

- **eslint-plugin-no-barrel-files**: https://github.com/art0rz/eslint-plugin-no-barrel-files (v1.3.1, 2026-10)
  - `no-barrel-files` with an `allow` glob; `prefer-source-imports` autofixes, understands tsconfig `paths`.
- **eslint-plugin-barrel-files**: https://github.com/thepassle/eslint-plugin-barrel-files (Pascal Schilp; last pushed 2025-02, less active).

- **Bulletproof React project-structure**: see 02. It explicitly **reversed** its earlier advice: feature barrels are no longer recommended.

## (B) Prior art: agent skills and rule files

- **vercel-labs/agent-skills, `react-best-practices`**: https://github.com/vercel-labs/agent-skills/tree/main/skills/react-best-practices (v1.0.0, Jan 2026)
  - ~70 performance rules, one file per rule, with `impact` frontmatter and Incorrect/Correct examples. **A format worth copying.**
  - Nothing about folder structure; the only adjacent rule is `bundle-barrel-imports`. Overlaps heavily with our local `react-best-practices`.
- **vercel-labs/agent-skills, `composition-patterns`**: https://github.com/vercel-labs/agent-skills/tree/main/skills/composition-patterns
  - `architecture-avoid-boolean-props`, `architecture-compound-components`, `state-lift-state`, `patterns-children-over-render-props`, `react19-no-forwardref`. Useful for "how to split components".
- **pproenca/dot-skills, `feature-arch`**: https://github.com/pproenca/dot-skills/tree/main/skills/.curated/feature-arch (v1.1.0, Jul 2026). **The closest prior art.**
  - 43 rules (`struct-`, `import-`, `bound-`, `fquery-`, `fcomp-`, `fstate-`, `test-`, `name-`).
  - Produces a blueprint: target tree, public API, N×N import matrix, migration plan.
  - A `relations/<other-feature>/` escape hatch; `fquery-feature-scoped-keys`.
  - Internal conflict: `import-public-api` vs `import-avoid-barrel-files`.
- **`frontend-architecture`** (stareezy-1, mirrored in sickn33/antigravity-awesome-skills): https://github.com/sickn33/antigravity-awesome-skills/blob/main/skills/frontend-architecture/SKILL.md
  - **Promotion ladder**: local → module → shared → package, only when a second consumer appears.
  - "one mixed barrel can pull credentials or server dependencies into a client boundary".
  - Downside: verbose, `.gitkeep` scaffolding.
- **flpbalada `project-structure`**: https://github.com/flpbalada/fb-skills/blob/main/skills/project-structure/SKILL.md
  - Bulletproof distilled, with a placement table and a fixed answer block ("Code / Scope / Location / Reason / Can import from / Must not import from").
- **PatrickJS/awesome-cursorrules**: https://github.com/PatrickJS/awesome-cursorrules. Mostly low quality. The one useful file is `rules/nextjs-tanstack-query.mdc` (`queryOptions`, prefetch + `HydrationBoundary`, `app/posts/_components/`).
- **anthropics/skills**: https://github.com/anthropics/skills. No architecture skill. Use `skill-creator` as a format reference.
- **Not opened, not cited:** vandriesh/react-gradual-architecture, tianyili react-architect-skills, jenishshrestha fdd-architecture, supercent-io file-organization.

## Takeaways for the skill

- **Enforcement ladder:**
  1. `no-restricted-imports` against deep imports.
  2. `import/no-restricted-paths` for one-way flow.
  3. boundaries, if a richer model is needed.
  4. dependency-cruiser in CI for cycles and feature isolation.
  5. `server-only`.
- **Barrels:** the evidence supports direct imports in the app plus `optimizePackageImports` for third-party packages. The skill has to state one explicit rule.
- **Formats worth copying:** rule-per-file with impact (Vercel, pproenca), a fixed "placement decision" block (flpbalada), the promotion ladder (stareezy).
