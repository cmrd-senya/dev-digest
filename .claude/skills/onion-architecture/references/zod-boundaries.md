# Zod at the boundaries

> "Parse, don't validate" (Alexis King). Parse untrusted data once, at the edge,
> into a type that proves it is valid. Pass that type inward. "Push the burden of
> proof upward as far as possible, but no further."

Zod belongs to the **edges** of the onion. The domain receives values that are
already typed and never re-checks them. For the Zod API see the `zod` skill.

**Version:** the server uses Zod **3.25** (`import { z } from 'zod'` resolves to v3).
zod.dev now documents Zod 4, so cite https://v3.zod.dev for v3 APIs. Zod 4-only
APIs such as `z.email()` and `z.strictObject()` are not available in v3.

## The edges in this repo

| Edge | Where it is parsed | Schema lives in |
|---|---|---|
| HTTP params / query / body | route `schema: { params, querystring, body }` through `fastify-type-provider-zod` | `@devdigest/shared` contracts, `modules/_shared/schemas.ts` |
| Environment | `platform/config.ts` (`EnvSchema.parse(env)`) once at boot | `platform/config.ts` |
| LLM structured output | `parseWithRepair` / `completeStructured` in `reviewer-core` | the contract passed as `schema` (e.g. `Review`) |
| GitHub, git responses | inside the adapter (`src/adapters/github`, `src/adapters/git`), mapped to `@devdigest/shared` types | adapter code / shared |
| Settings JSON from the DB | the repository or mapper, when a `jsonb` column holds user data (e.g. `FeatureModelChoice.safeParse` in `settings/feature-models.ts`) | shared |
| Secrets file | `adapters/secrets/local.ts` | adapter |

Everything to the right of these points is typed: services, domain functions and
repository ports take `z.infer<typeof X>` types or domain types, not `unknown`.

## Rules

1. **One parse per edge.** No `Schema.parse()` in a service or domain function on data
   that was already parsed. If the type says it is valid, it is.
2. **Route schemas, not handler parses.** Declare schemas on the route; do not call
   `X.parse(req.body)` in the handler (`server/CLAUDE.md`).
3. **Contracts are not domain models.** `@devdigest/shared` schemas describe the wire.
   Reusing their *types* inside the domain is fine when they match exactly (a
   `Severity` enum). When the domain needs a different shape, define a domain type and
   map at the route or the repository.
4. **`jsonb` is an edge.** Data read from a `jsonb` column was written by an older
   version or a user, so parse it with `safeParse` in the repository and fall back to
   a default. Do not trust it with a cast.
5. **Do not re-parse DB rows from typed columns.** A row that fails a schema means
   the schema has drifted, not that the client sent bad input. Fix the schema or the
   migration instead.
6. **No `as` casts on untrusted data.** A cast asserts and checks nothing at runtime.
7. **Unknown keys are stripped by default** in object schemas. Use `.strict()` on a
   request body when an unknown key should be rejected instead (for example, to catch
   misspelled settings).

## Branded IDs (optional)

When two ids of the same primitive type are easy to swap (`prId` vs `reviewId`, both
`string`), brand them at the edge:

```ts
import { z } from 'zod';
export const PrId = z.string().uuid().brand<'PrId'>();
export type PrId = z.infer<typeof PrId>;          // string & z.BRAND<'PrId'>

// route: params: z.object({ id: PrId }) → req.params.id is PrId
// port:  findLatestReviews(workspaceId: string, prId: PrId)
```

- `.brand()` is compile-time only. It changes nothing in `.parse()` at runtime.
- Use it only where a mix-up is plausible and costly. Do not brand every string.
- Repositories return branded ids by casting in the mapper (`row.id as PrId`). The
  database is a trusted source for its own primary keys.

## Sources

- Alexis King, Parse, don't validate: https://lexi-lambda.github.io/blog/2019/11/05/parse-don-t-validate/
- Zod 3 docs: https://v3.zod.dev
- Zod 4 docs (for contrast only): https://zod.dev/api
- Runtime validation in TypeScript: where Zod ends and the type system begins *(not opened)*: https://dev.to/gabrielanhaia/runtime-validation-in-typescript-where-zod-ends-and-the-type-system-begins-4e9e
