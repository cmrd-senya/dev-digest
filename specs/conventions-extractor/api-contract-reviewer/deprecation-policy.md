---
name: deprecation-policy
description: Flag public routes, exports and fields that are removed silently instead of being marked deprecated for at least one release with a pointer to their replacement.
type: rubric
---

# deprecation-policy

Removal is the last step of a deprecation, never the first. Before something
public disappears it must ship, for at least one release, in a deprecated state
that keeps working and tells callers what to use instead.

## A proper deprecation has
1. **The old thing still works**, as an alias, a redirect (`308` for routes) or a
   thin wrapper that calls the new code.
2. **A machine-visible marker**: `@deprecated` JSDoc on exports and types; a
   `Deprecation: true` and `Sunset: <date>` header (RFC 8594) or a `Link: <new>;
   rel="successor-version"` header on routes; `deprecated: true` in OpenAPI.
3. **A pointer to the replacement** in that marker ("use `POST /api/comment/add`").
4. **A removal date or version** and a changelog line.

## Flag
- **CRITICAL** (together with `breaking-change`): a public thing deleted in the
  same PR that introduces its replacement.
- **WARNING**: a replacement is added but the old route/export has no
  `@deprecated` marker or deprecation header, so callers never learn to migrate.
- **SUGGESTION**: a deprecation marker without a replacement or removal version.

## Bad
```ts
export function getComments(blogId: string) { … }   // deleted in this PR
export function listComments(q: { blogId: string }) { … } // added in this PR
```

## Good
```ts
/** @deprecated since 2.5 — use listComments({ blogId }). Removed in 3.0. */
export const getComments = (blogId: string) => listComments({ blogId });
export function listComments(q: { blogId: string }) { … }
```
