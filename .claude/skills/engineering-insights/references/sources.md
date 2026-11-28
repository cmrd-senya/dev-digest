# Sources for the engineering-insights skill

Background for people editing the skill. Not needed to run it. Each source lists what
the skill took from it and where the skill deliberately differs.

## Contents

- Learnings-loop guides
- Hooks, memory and context
- Skill authoring (Anthropic)
- Self-improving CLAUDE.md
- Comparable skills
- Where the sources disagree
- Not yet implemented

## Learnings-loop guides

- **Self-Learning AI Skill System with Learnings.md + Wrap-Up Skill** (MindStudio, 2026-03-24)
  https://www.mindstudio.ai/blog/self-learning-ai-skill-system-learnings-md-wrap-up
  Taken: the seven fixed sections; the "usable cold" rule; the vague-versus-useful
  example; wrap-up after a session of 30+ minutes that hit a problem, decision or
  discovery; the ~200-entry limit; splitting into topic files; append-only in a team;
  treating the file as a draft to spot-check; committing it to git.
- **How to Build a Learnings Loop for Claude Code Skills** (MindStudio, 2026-03-19)
  https://www.mindstudio.ai/blog/how-to-build-learnings-loop-claude-code-skills
  Taken: a date on every entry; one insight per bullet; "append, or correct with a
  dated note"; the test "would a future session change behaviour because of this?".
  Also offers a start-of-session check: "confirm you've read LEARNINGS.md and summarize
  the top 3 most relevant points".
- **Self-Learning Claude Code Skill with Learnings.md** (MindStudio, 2026-03-22)
  https://www.mindstudio.ai/blog/self-learning-claude-code-skill-learnings-md
  Taken: a short, sharp file beats a long stale one. Not taken: its rule that every
  task must write an entry even when nothing was learned, and its
  Observation/Action/Confidence entry format.

## Hooks, memory and context

- **Compounding Knowledge Loop in Claude Code** (MindStudio, 2026-04-08)
  https://www.mindstudio.ai/blog/compounding-knowledge-loop-claude-code
  Taken: what to keep (decisions with trade-offs, non-obvious fixes, new conventions,
  context about specific files) and what to drop (routine edits, trivial fixes).
  Shows a `Stop` hook that runs a capture script.
- **Self-Evolving Claude Code Memory with Obsidian + Hooks** (MindStudio, 2026-04-07)
  https://www.mindstudio.ai/blog/self-evolving-claude-code-memory-obsidian-hooks
  Taken: the Patterns / Mistakes / Decisions / Context categories, mapped onto the
  seven sections; "only include it if a developer might forget or get it wrong again".
- **What Is Claude Code Auto-Memory** (MindStudio, 2026-03-24)
  https://www.mindstudio.ai/blog/what-is-claude-code-auto-memory
  Taken: the filter criteria of recurrence, inferability from code, stability and
  project specificity; a wrong entry propagates into every later session, so review early.
- **Skills vs Hooks** (MindStudio, 2026-04-30)
  https://www.mindstudio.ai/blog/claude-code-skills-vs-hooks-difference
  Taken: a skill fires only if the model decides to; a hook is fired by the system.
- **Code Scripts vs Markdown Instructions** (MindStudio, 2026-04-01)
  https://www.mindstudio.ai/blog/claude-code-skills-code-scripts-vs-markdown-instructions
  Taken: script the deterministic steps, keep prose for judgment. Choosing what is
  worth recording is judgment, so this skill has no script.
- **Context Compounding Explained** (MindStudio, 2026-04-02)
  https://www.mindstudio.ai/blog/claude-code-context-compounding-explained
  Taken: keep always-loaded context small, which is why learnings live in per-package
  files and not in `CLAUDE.md`.

## Skill authoring (Anthropic)

- **Skill authoring best practices**
  https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices
  Taken: third-person description that says what the skill does and when to use it;
  name of lowercase letters, numbers and hyphens; body under 500 lines; reference
  files one level deep; a table of contents in reference files over 100 lines; a
  strict template for the entry format.
- **Lessons from building Claude Code: How we use skills** (2026-06-03)
  https://claude.com/blog/lessons-from-building-claude-code-how-we-use-skills
  Taken: put trigger phrases in the description; a skill is a folder, with templates
  under `assets/`; do not state the obvious; start with a few lines and grow from
  real failures; skills can register hooks that live only while the skill is active.

## Self-improving CLAUDE.md

- **CLAUDE.md: Building Persistent Memory for AI Coding Agents** (Eugene Oleinik, 2025-12-30)
  https://dev.to/evoleinik/claudemd-building-persistent-memory-for-ai-coding-agents-5322
  Taken: one-line entries such as "Prisma Accelerate has 5MB response limit - use
  select not include"; capture after the fix is confirmed; exclude generic knowledge,
  one-time issues and anything already documented; the monthly prune; "not a fix for
  bad tooling, fix the root cause when possible".
- **Self-Improving AI: One Prompt That Makes Claude Learn From Every Mistake** (Aviad Rozenhek, 2025-11-07)
  https://dev.to/aviad_rozenhek_cba37e0660/self-improving-ai-one-prompt-that-makes-claude-learn-from-every-mistake-16ek
  Taken: lead with why; be concrete; generalise one level up from the incident.

## Comparable skills

- **retrospective** (glebis/claude-skills)
  https://github.com/glebis/claude-skills
  Taken: user corrections are the highest-signal source; show the exact proposed text,
  not a title. Not taken: its approval question before writing.
- **lessons-learned** (lgbarn/shipyard)
  https://mcpmarket.com/tools/skills/lessons-learned-retrospectives
  Taken: the reject list (duplicates, generic truisms, more than two sentences,
  line-number references that go stale).
- **CLAUDE.md Lessons Manager** (xtone/ai_development_tools)
  https://mcpmarket.com/tools/skills/claude-md-lessons-manager
  Taken: the `lesson, reason` entry shape; a duplicate check before writing; naming
  project-specific types and classes in the entry.
- **Omega memory, Reddit draft** (glama.ai, `@omega-memory/Omega`, `docs/reddit-drafts.md`)
  Not fetched: the link in the research notes is truncated. Cited there for the
  "10-15 minutes per session re-explaining architecture" experience report.

## Where the sources disagree

- **When to write**: one guide says after every task even if nothing was learned; the
  others say only when something passes the filter. This skill writes nothing when
  nothing passes.
- **Review cadence**: weekly, every few weeks, monthly and quarterly all appear. The
  course material uses monthly.
- **Size limit**: 80-100 bullets, 30 items and 200 entries all appear. This skill
  warns at about 200 per file, which is per package.
- **Duplicates**: several guides say to extend the existing entry. That conflicts with
  append-only, so this skill skips duplicates and appends a superseding entry for
  corrections.
- **Evidence**: the research notes ask for `file:line`; the shipyard skill rejects line
  numbers as ephemeral. This skill cites file and symbol, with a line number only as
  a fallback.

## Not yet implemented

- **Automatic capture**: every guide agrees a manually triggered wrap-up is skipped
  too often. The planned fix is a `Stop` hook that runs this skill.
- **Pruning**: the skill only appends. Removing stale entries, resolving conflicts and
  splitting a large file are done by a person, about once a month.
