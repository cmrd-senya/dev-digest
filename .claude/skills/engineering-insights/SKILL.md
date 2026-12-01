---
name: engineering-insights
description: Appends non-obvious engineering learnings from the current session to the LEARNINGS.md of each package the work touched (server, client, reviewer-core, e2e, repo-intel). Use at the end of a task or session where a problem was debugged, an approach failed, a decision was made or a library behaved unexpectedly, and during work as soon as something non-obvious is discovered. Also use when the user says "/engineering-insights", "wrap up", "capture learnings", "what did we learn", "add to learnings" or "retro".
---

# Engineering insights

Record what this session learned so the next session in the same package starts with
it. Each package keeps its own `LEARNINGS.md` next to its code.

## 1. Pick the file

Write to the `LEARNINGS.md` of the package the learning is about, not the one where
the session started:

| Learning is about | File |
|---|---|
| API, database, adapters | `server/LEARNINGS.md` |
| Indexing, repo map, ranking | `server/src/modules/repo-intel/LEARNINGS.md` |
| Web app | `client/LEARNINGS.md` |
| Review engine, prompts, grounding | `reviewer-core/LEARNINGS.md` |
| Browser flows | `e2e/LEARNINGS.md` |
| Scripts, Docker, CI, cross-package | `LEARNINGS.md` in the repo root |

If the file does not exist, create it as an exact copy of
[assets/LEARNINGS.template.md](assets/LEARNINGS.template.md) with the package name in
the title. A learning that spans two packages goes in both files.

## 2. Decide what is worth an entry

Write an entry only if a future session would act differently because of it. Good
sources: a fix found after several attempts, an approach that was tried and abandoned,
a correction from the user, a decision that involved a trade-off, a dependency that
did not behave as documented, a file with a non-obvious downstream effect.

Skip it when any of these is true:

- It is obvious to anyone reading the code, or it is general programming knowledge.
- It is already in a `CLAUDE.md`, a README or the same `LEARNINGS.md`.
- It was a one-time situation that will not recur (a typo, a flaky network call).
- It cannot be stated without a paragraph of backstory.

A session with nothing that passes this filter gets no entries. Say so and stop;
do not write filler.

## 3. Write the entry

One bullet per learning, in the section it belongs to:

```
- YYYY-MM-DD: <what to do or avoid>, because <the cause or the failure it produces>. (`path/to/file.ts:LINE`, `symbolName`)
```

- The entry must be usable cold: a reader with no memory of this session knows what
  to do and where. Name the function, command, flag, limit or error text.
- Give the reason. A rule without its cause cannot be judged when the code changes.
- Point at the evidence as `path:line` plus the symbol: the line number makes the
  reference clickable and shows exactly where to look; the symbol finds the spot
  again after the line moves. Paths are relative to the package root. Get the line
  with `grep -n` right before writing, never from memory. For a test, point at the
  `it(...)` / helper line. For an entry about a command or a tool with no code
  location, write `(no code location)` instead.
- One or two sentences. Use today's date.

| Bad | Good |
|---|---|
| Promises can be tricky. | `Promise.all()` in the ingest pipeline times out past 30 items; use `Promise.allSettled()` in batches of 10. (`ingest/run.ts:42`, `ingestAll`) |
| Fixed the regex. (`extract.ts`) | A regex alternation whose branches both match `\\` backtracks exponentially; exclude the char from the second branch. (`src/adapters/codeindex/extract.ts:39`, `sanitizeLine`) |
| Be careful with shared types. | A contract changed in `server/src/vendor/shared` is not seen by the web app until it is copied to `client/src/vendor/shared`; the two are separate files. |

Sections, in this order:

- **What Works**: approaches and solutions that held up.
- **What Doesn't Work**: dead ends and antipatterns, with why they fail. Fill this
  one first; it is the most valuable and the most often skipped.
- **Codebase Patterns**: conventions and decisions, with the reason for the decision.
- **Tool & Library Notes**: dependency quirks, with the version if it matters.
- **Recurring Errors & Fixes**: the error text, then the fix.
- **Session Notes**: one dated line summarising the session, only when entries were added.
- **Open Questions**: what is still unexplained and where to look next.

## 4. Append, never rewrite

- Add each entry at the end of its section. Do not edit, reorder, merge or delete
  existing entries, including ones that look wrong or outdated.
- One exception: you may refresh the `:LINE` of an existing entry's reference (or add
  a missing one) when the code moved, as long as the symbol still matches. Change
  nothing else in that entry.
- If a new learning contradicts an existing entry, append the new one ending with
  `Supersedes the YYYY-MM-DD entry on <topic>.` and tell the user about the conflict.
- If the learning is already recorded, do not add it again.
- Never write secrets, tokens, or values from `.env` files.
- Do not touch `CLAUDE.md` files and do not write into `server/clones/`.

## 5. Report

End by listing each file written and the exact entries added to it, so the user can
review them. The entries are a draft: the user decides what stays. If a file now has
more than about 200 entries, say that it needs pruning or splitting; do not prune it.

Background and the sources this skill is based on are in
[references/sources.md](references/sources.md). They are not needed to run the skill.
