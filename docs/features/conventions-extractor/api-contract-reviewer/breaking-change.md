---
name: breaking-change
description: Flag every removed or renamed public route, export, field, parameter or event that existing consumers still call, unless the old name keeps working.
type: rubric
---

# breaking-change

A public contract is anything a consumer outside this diff can depend on: HTTP
method + path, query/body parameters, response fields, status codes, exported
functions/classes/types, CLI flags, event names and payloads, env/config keys.

## Flag as CRITICAL
- A route is deleted or its path or method changes (`POST /api/blog/add-comment`
  → `POST /api/comment/add`) with no alias or redirect left behind.
- An exported symbol is deleted or renamed and nothing re-exports the old name.
- A request parameter becomes required, or an accepted value is now rejected.
- A positional argument is inserted, removed or reordered in an exported function.
- A field consumers read is removed or renamed in a response or event payload.

## How to check
1. List every deleted/renamed line that defines a route, export or field.
2. Search the diff for a replacement that keeps the OLD name working.
3. If none exists, report the finding on the line that removes or renames it, and
   name the old contract, the new one, and who breaks.

## Bad
```ts
// before
router.post('/api/blog/add-comment', addComment);
// after: the old route is gone, every existing client gets 404
router.post('/api/comment/add', addComment);
```

## Good
```ts
router.post('/api/comment/add', addComment);
/** @deprecated use POST /api/comment/add; removed in v3. */
router.post('/api/blog/add-comment', deprecated('/api/comment/add'), addComment);
```
