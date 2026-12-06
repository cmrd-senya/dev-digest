# Learnings: reviewer-core

Notes left by earlier sessions for the next one. Append-only: add entries at the end
of a section, never rewrite existing ones. Entries are drafts until a human has
reviewed them. Written by the `engineering-insights` skill.

## What Works

## What Doesn't Work

## Codebase Patterns
- 2026-12-06: Skills are rendered into the SYSTEM message between the agent prompt and `INJECTION_GUARD`, but `assembly.system` deliberately excludes them (the trace shows skills as their own block); so `assembly.system` is no longer the exact system message when skills exist. (`src/prompt.ts:119`, `assemblePrompt`)

## Tool & Library Notes

## Recurring Errors & Fixes

## Session Notes
- 2026-12-06: Skills: `renderSkill` + `SKILLS_HEADING` exported; skills moved from the user message to the system message. Spec: `docs/features/skills/`.

## Open Questions
