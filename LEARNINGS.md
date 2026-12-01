# Learnings: repo root (scripts, CI, cross-package)

Notes left by earlier sessions for the next one. Append-only: add entries at the end
of a section, never rewrite existing ones. Entries are drafts until a human has
reviewed them. Written by the `engineering-insights` skill.

## What Works

## What Doesn't Work

## Codebase Patterns

## Tool & Library Notes
- 2026-11-30: The course design file (`DevDigest Design (standalone).html`) cannot be grepped for UI text: its sources are one JSON line of `{uuid: {mime, compressed, data}}` entries with gzip + base64 data. Decode each entry (base64 → gunzip) into a folder outside the repo and grep there; the PR list design is `screen_dashboard.jsx` (`FindingsCell`, `FindingsTooltip`). (no code location)

## Recurring Errors & Fixes

## Session Notes
- 2026-11-30: Added per-package `docs/README.md` code maps and `specs/` indexes, the PR Findings Column spec in `docs/features/`, and `file:line` references in LEARNINGS (skill format updated).

## Open Questions
