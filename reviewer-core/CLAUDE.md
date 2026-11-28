# reviewer-core (`@devdigest/reviewer-core`)

Conventions for the review engine. The pipeline and public API are in `README.md` in
this folder: read it before changing prompt assembly, grounding or the run loop.

## Rules

- Keep the package pure. No database, GitHub, filesystem, network or `process.env`
  access. The one side effect is `llm.completeStructured(...)` on the injected provider.
- Callers pass resolved strings (system prompt, repo map, callers digest), not ids or
  slugs. Resolving them is the server's job.
- New prompt inputs follow the omit-when-empty contract: an absent or blank slot
  leaves its section out, so the prompt is unchanged for existing callers.
- Anything derived from the PR or the repo is untrusted and must be wrapped with
  `wrapUntrusted()`. Do not defend against prompt injection by keyword-scanning text;
  the single defense is `INJECTION_GUARD` in `src/prompt.ts`.
- Grounding runs once, after reduce, for every strategy. Do not add a path that
  returns findings without `groundFindings()`.
- The score comes from `scoreFromFindings()` on the grounded findings. Do not
  surface the model's own `score`.
- Export new public functions from `src/index.ts`; the server imports only from there.

## Gotchas

- This package uses npm (`package-lock.json`), unlike `server/` and `client/`.
- `build` is a type-check; nothing is emitted. The server runs this source through a
  tsconfig alias, so a type error here breaks the server too.
- `@devdigest/shared` resolves to `../server/src/vendor/shared`. Contract changes are
  made there, and they trigger this package's CI.
- The server defaults to the `single-pass` strategy. `map-reduce` makes one LLM call
  per file and is used only when an agent asks for it, so test both when touching
  `src/review/run.ts`.
