---
name: response-schema
description: Flag any change to the shape of a response or event payload (type, optionality, nullability, enum values, nesting, units, error format) that a consumer parsing the old shape would misread.
type: rubric
---

# response-schema

Consumers parse responses with assumptions baked in. A compatible change only
ADDS optional output; everything else needs a version or a migration path.

## Flag as CRITICAL
- A field changes type (`id: number` → `id: string`, `price: 12.5` → `"12.50"`).
- An always-present field becomes optional or nullable (`user.email` may now be
  `null`): readers that call `.toLowerCase()` crash.
- An enum loses a value or a value is renamed (`status: 'done'` → `'completed'`).
- A field moves (`data.items` → `items`, `{ user }` → `{ data: { user } }`).
- A list becomes paginated or wrapped (`[...]` → `{ items, next }`).
- The error body format or the status code of a known error changes
  (`404` → `200 { found: false }`).

## Flag as WARNING
- A new enum value appears in output (exhaustive `switch` statements in clients
  fall through).
- Units, precision, time zone or sort order change without a field rename.
- Server-side validation now rejects input the old schema accepted.

## Bad
```ts
// before: { comment: string }
return reply.send({ content: c.text }); // renamed field, old clients read undefined
```

## Good
```ts
// Additive: new name, old name kept until the next major version.
return reply.send({ content: c.text, /** @deprecated use content */ comment: c.text });
```

Cite the changed schema line (Zod/TS type, serializer, or `reply.send` shape) and
state the old and new shape side by side.
