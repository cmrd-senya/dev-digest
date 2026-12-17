---
name: semver-discipline
description: Flag a breaking public-contract change that ships without a major version bump, a new API version, or a changelog entry saying what breaks.
type: rubric
---

# semver-discipline

Version numbers are a promise to consumers. Map each contract change in the diff
to the bump it requires, then check that the PR makes that bump.

| Change | Required bump |
|---|---|
| Remove/rename a route, export, field, flag; change a type; make input required; change error format | **MAJOR** (or a new API version like `/v2/...`) |
| Add a route, export, optional input, optional output field, enum value in input | MINOR |
| Bug fix with no contract change | PATCH |

## Flag
- **WARNING**: a MAJOR-level change while `package.json` `version`, the API
  version prefix (`/v1/`), or the OpenAPI `info.version` keeps its major number.
- **WARNING**: a MAJOR-level change with no `CHANGELOG.md` / release-note entry
  naming the removed or changed contract and the migration.
- **SUGGESTION**: a MINOR-level addition with no changelog entry.

Do not demand a bump for packages that are private and versionless (`"private":
true` with no published consumers). Say so in the finding if you are unsure.

## Bad
```diff
- "version": "2.4.1",
+ "version": "2.5.0",
  // ...same PR deletes GET /api/v2/comments
```

## Good
```diff
- "version": "2.4.1",
+ "version": "3.0.0",
+ ## 3.0.0 — BREAKING: GET /api/v2/comments removed; use GET /api/v3/comments?blogId=
```
