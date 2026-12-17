# Spec: Workflow retro (Claude Code skill)
Spec ID: SPEC-03
Status: approved
Supersedes: —
Designs: — (no UI; output is a Markdown report and one JSONL line per run)

Language note: written in English at the user's request. Section structure follows the
SPEC-01 template, with the headings translated.

## Problem and user

The user is a developer working on DevDigest in Claude Code. A growing share of the
work runs as multi-agent workflows. The main session spawns subagents (`specreator`,
`implementation-planner`, `pr-self-review` reviewers) or runs a Workflow script.
After such a run the user cannot tell:

- what it cost (tokens, USD, cache share);
- how many agents ran, in what order, and where the time went (agents working or
  waiting on the user);
- where the process lost time: questions bounced back to the parent, files re-read by
  every agent, permission denials, a report the parent had to rework.

All the raw data is already on disk in the session transcripts
(`~/.claude/projects/<project-slug>/<session-id>.jsonl` and
`<session-id>/subagents/agent-<agentId>.jsonl`). Nobody reads it, so the agent
definitions and briefs never improve. One real example from the session that wrote
SPEC-02: `specreator` ran as a subagent without `AskUserQuestion`. It returned its
questions to the parent, which cost an extra round trip, and the parent then
hand-edited the spec's Open questions.

The `workflow-retro` skill turns one finished session into a retrospective. A script
computes the numbers. The model writes only the qualitative part and proposes concrete
changes to agents and briefs as diffs. It applies a diff only after the user approves it.

## Goals / Non-goals

Goals:
- A local skill `.claude/skills/workflow-retro/` (`SKILL.md`, `scripts/`, `pricing.json`,
  `references/report-template.md`), run by hand.
- A deterministic script that parses the transcripts and computes every number in
  the report: tokens, cost, agent count, timeline, durations, critical path and idle
  time, tool calls, errors and denials, files read per agent, duplicate reads, context
  peak, compactions, user interventions, bounces.
- A qualitative part written by the model for each agent: what was hard, what was easy,
  what was duplicated, what was missed. Plus handoff quality and output usefulness.
- One Markdown report per run in `docs/workflow-retros/<YYYY-MM-DD>-<slug>.md` and one
  summary line per run appended to `docs/workflow-retros/runs.jsonl`, with a trend
  against earlier runs.
- Action items written as proposed diffs to `.claude/agents/*.md` or to the brief
  templates of local skills. A diff is applied only after the user explicitly approves
  it in the conversation.
- Redaction: no secret value reaches the report, the JSONL line or the model's context
  through the script's output.

Non-goals:
- An automatic trigger (a Stop or SubagentStop hook). Manual only for now.
- Code learnings. Those belong to `engineering-insights` and `LEARNINGS.md`. This
  skill judges the process and the agents, not the code, and never writes
  `LEARNINGS.md`.
- Changing DevDigest product code, the API, the DB or the web UI. No package changes
  at runtime.
- Live pricing lookups over the network. Prices come from a table kept in the skill.
- Retros across several sessions in one report. Trends come from `runs.jsonl`.
- Spawning subagents for the analysis. The retro runs in the main session.
- Committing the report or pushing anything. The user decides what to commit.

## User stories

1. As a developer, after a multi-agent session I type `/workflow-retro` and get a
   report with the tokens, the USD cost and the cache share, per agent and per model.
2. As a developer, I see the order the agents ran in, how long each took, and how much
   of the wall time was spent waiting for me.
3. As a developer, I see which files several agents read, which questions a subagent
   bounced back, and where a permission denial or tool error wasted calls.
4. As a developer, I read a short qualitative note per agent, with what was hard,
   what was easy, what was duplicated and what was missed, based on its brief and
   report.
5. As a developer, I get concrete proposed diffs to agent definitions or brief
   templates, and nothing changes until I approve one.
6. As a developer, I compare this run with earlier ones through `runs.jsonl`
   (cost, agents, bounces, interventions).
7. As a developer, I can run a retro of an earlier session by passing its id.

## Acceptance criteria (EARS)

Invocation and session choice

- **AC-1** WHEN the user types `/workflow-retro` or asks for a retro of the workflow
  or of the agents, the skill shall start. A bare "retro" stays with
  `engineering-insights`.
- **AC-2** WHEN the skill is started without a session id, the script shall analyse
  the current session: the most recently modified `<session-id>.jsonl` in
  `~/.claude/projects/<project-slug>/`, where the slug is the cwd with every `/`
  replaced by `-`.
- **AC-3** WHERE a session id argument is given, the script shall analyse that session
  in the current project's transcript folder.
- **AC-4** IF the given session id has no transcript in the current project folder,
  THEN the script shall exit non-zero with the message `session <id> not found` and
  list the 5 most recent session ids with their start time. No report is written.
- **AC-5** WHEN the current session is analysed, the script shall exclude every entry
  from the turn that invoked `workflow-retro` onward, so the retro does not count
  itself.
- **AC-6** The report header shall state the analysed session id, its first and last
  timestamp, and the git branch recorded in the transcript.

Deterministic numbers (script)

- **AC-7** The script shall be plain Node >= 22 (`.mjs`, standard library only, no
  `npm install`), tested with `node --test`.
- **AC-8** The script shall count each assistant API response once, deduplicated by
  `message.id` (falling back to `requestId`). Claude Code writes one response as
  several JSONL entries that repeat the same `usage`.
- **AC-9** The script shall sum `input_tokens`, `output_tokens`,
  `cache_creation_input_tokens` and `cache_read_input_tokens` per agent, per model and
  in total. It shall report `output_tokens_details.thinking_tokens` as a separate
  figure that is included in output tokens, not added to them.
- **AC-10** The script shall count as agents the main session plus every
  `subagents/agent-<agentId>.jsonl` file of the session. It shall report the count of
  subagents and of invocations separately: a resumed subagent is one agent with
  several invocations.
- **AC-11** The script shall link each subagent to the `Agent`/`Task` tool call that
  started it (subagent type, description, parent agent) through the tool-call id and
  the `agentId` in the result or task notification.
- **AC-12** IF a subagent transcript cannot be linked to a spawning tool call, THEN
  the script shall still count it and list its parent as `unknown`, with the reason
  (`workflow-script`, `unmatched`).
- **AC-13** The script shall build a timeline of every agent invocation (start, end,
  duration, parent), ordered by start time, and mark invocations whose intervals
  overlap as parallel.
- **AC-14** The script shall compute, for the main session, the wall time, the time
  any agent was active (union of intervals), and the user-wait time: the gaps between
  the end of an assistant turn and the next real user message.
- **AC-15** The script shall count tool calls per agent and per tool, tool results
  with `is_error`, and among those the permission denials (hook denials, user
  rejections, permission-mode denials), classified by a fixed pattern list kept in the
  script.
- **AC-16** The script shall count a retry when the same agent repeats the same tool
  with the same input right after an error, and report retries and identical repeated
  `Read` calls as wasted calls.
- **AC-17** The script shall list the files each agent read with `Read`, and list
  every file read by two or more agents, with the agents and the read count.
- **AC-18** The script shall list, for each subagent, the files it read that its
  parent had already read before spawning it (rediscovery candidates).
- **AC-19** The script shall report per agent the peak context size: the maximum over
  its responses of `input_tokens + cache_creation_input_tokens +
  cache_read_input_tokens`.
- **AC-20** The script shall report per agent the number of compactions it can
  detect. IF the transcript format gives no compaction marker, THEN it shall report
  `unknown` instead of 0.
- **AC-21** The script shall count user interventions in the main session: every
  real user message after the first prompt (not a tool result, task notification,
  command output or meta entry), with its timestamp and the step it came at (the last
  agent invocation that ended before it). Interrupts are counted separately.
- **AC-22** The script shall count bounces per subagent: an invocation whose final
  report contains a `## Questions for the user` heading, or that was followed by a
  resume of the same `agentId` with new input.
- **AC-23** The script shall list, for each subagent, the files it wrote that the
  parent later changed with `Write` or `Edit` (rework candidates).

Cost

- **AC-24** The script shall compute the USD cost per model and per agent from
  `.claude/skills/workflow-retro/pricing.json`. The table holds per-model rates for
  input, output, cache write and cache read, an `as_of` date and a source URL. The
  model id is taken from `message.model`, falling back to `requestedModel`.
- **AC-25** The report shall show the cache share: cache-read and cache-write tokens
  and their cost as a share of total input tokens and of total cost.
- **AC-26** IF a model in the session is missing from the pricing table, THEN the
  script shall leave its cost empty, list it under `unpriced models`, and mark the
  total cost as incomplete. It shall never guess a price.
- **AC-27** IF `pricing.json` `as_of` is more than 90 days before the session date,
  THEN the report shall print a warning that the prices may be stale, with the
  `as_of` date.

Qualitative part (model)

- **AC-28** The skill shall have the model write only the qualitative sections. Every
  number in the report shall come from the script's output, which the script renders
  into the report's numbers sections.
- **AC-29** WHEN the script has run, the model shall read the script's redacted digest
  (each agent's brief, final report, user messages and error texts, truncated) and not
  the raw JSONL files.
- **AC-30** The model shall write, for each agent invocation, what was hard, what was
  easy, what it duplicated and what it missed, each pointing at evidence in the
  digest (a tool call, a file, a quote of at most 200 characters).
- **AC-31** The model shall write a handoff-quality note for each subagent that has
  rediscovery candidates (AC-18) or bounces (AC-22), naming the information the brief
  should have carried.
- **AC-32** The model shall write an output-usefulness verdict per subagent (`used as
  is`, `edited`, `reworked`, `discarded`), based on AC-23 and the parent's later
  turns.
- **AC-33** The model shall write a critical-path note naming invocations that ran in
  sequence and had no data dependency, so they could have run in parallel.

Action items

- **AC-34** The report shall list action items as proposed unified diffs against
  `.claude/agents/*.md` or a local skill's brief template, each with the finding it
  addresses. Other suggestions are plain text.
- **AC-35** The skill shall apply a proposed diff only after the user's own message
  approves that action item by number. It shall never apply one on its own or on
  another agent's message.
- **AC-36** The skill shall never propose a diff to a skill pinned in
  `skills-lock.json`.

Output

- **AC-37** The skill shall write the report to
  `docs/workflow-retros/<YYYY-MM-DD>-<slug>.md`, where the date is the session start
  date and the slug matches `^[a-z0-9-]{1,40}$`, and create the folder if missing.
- **AC-38** IF a report with the same file name already exists, THEN the script shall
  add a numeric suffix (`-2`, `-3`) rather than overwrite it.
- **AC-39** WHEN the report is written, the script shall append exactly one JSON line
  to `docs/workflow-retros/runs.jsonl` with the fields listed under Non-functional
  requirements.
- **AC-40** The report shall include a trend block comparing this run's cost, agent
  count, bounces, user interventions and user-wait share with the median of the
  previous 5 lines in `runs.jsonl`. With no previous lines it shall say
  `first recorded run`.
- **AC-41** WHEN the retro ends, the skill shall print the report path, the total cost
  (or `incomplete`), the agent count and the numbered action items, and stop without
  applying anything.

Safety

- **AC-42** The script shall redact secrets from every excerpt it outputs, using a
  fixed pattern list: API key prefixes (`sk-`, `sk-ant-`, `ghp_`, `gho_`,
  `github_pat_`, `xox`, `AKIA`), `Bearer` tokens, PEM blocks, `NAME=value` lines whose
  name contains `KEY`, `TOKEN`, `SECRET` or `PASSWORD`, and strings of 32 or more
  base64/hex characters that contain at least one digit (so plain path-like runs
  such as `server/src/modules/reviews/repository` are not matched). Each match
  becomes `[REDACTED]`.
- **AC-43** The script shall never include the output of a tool call whose input
  references `.env`, `secrets.json` or `~/.devdigest/` in the digest. It shall record
  only that such a call happened.
- **AC-44** The report and the `runs.jsonl` line shall contain no raw transcript text
  beyond redacted excerpts of at most 200 characters each.

No subagents and degraded data

- **AC-45** IF the session has no subagents and no Workflow-script agents, THEN the
  skill shall still write the numbers report and the `runs.jsonl` line with
  `subagents: 0`, skip the per-subagent sections, and tell the user the session was
  single-agent.
- **AC-46** IF a JSONL line cannot be parsed, THEN the script shall skip it, count it
  under `malformed lines` in the report, and continue.
- **AC-47** IF the task notification for a subagent carries `subagent_tokens`,
  `tool_uses` or `duration_ms` but the subagent transcript is missing, THEN the script
  shall use those figures for that agent and mark them as `from notification`.

## Edge cases

- **Current session detection picks the wrong file** (two Claude sessions are open in
  the same repo): the header shows the session id and first timestamp (AC-6), and the
  user can rerun with the id (AC-3). The skill does not try harder than "most recently
  modified".
- **Retro of a retro**: the retro's own turns are excluded (AC-5). A second retro of
  the same session appends a second line. Trend readers take the latest line per
  `session_id` (AC-40 uses the previous 5 distinct sessions).
- **Resumed subagent** (`SendMessage` / resume with the same `agentId`): one agent,
  several invocations. Each invocation is a timeline row, and each resume counts as a
  bounce only if it brought new input from the parent (AC-22).
- **Nested agents**: a subagent that spawns its own subagents has those transcripts in
  the same `subagents/` folder. The parent link comes from the tool-call id in the
  subagent's transcript (AC-11). The timeline indents them under their parent.
- **Workflow scripts**: their agents are counted from their transcripts. Where no
  spawning tool call is found, the parent is `unknown (workflow-script)` (AC-12). The
  exact on-disk layout of Workflow runs has not been verified (Open question 1).
- **Compaction in the middle of the session**: tokens before and after are both
  counted. Peak context is taken across the whole session (AC-19, AC-20).
- **Session with a model change** (`/model`): costs are split per model (AC-24).
- **Very large transcripts** (hundreds of MB): the script streams line by line (see
  the limits below).
- **Session from before this skill existed**: works the same. The transcripts are the
  only input.
- **A secret in a user message or a command output**: redacted by pattern (AC-42). A
  secret with no known shape can slip past the patterns. That is why excerpts are
  capped at 200 characters (AC-44), and the user reviews the report before committing.
- **Approval comes from a subagent or a file**: not approval (AC-35). Only the user's
  own message counts.
- **Proposed diff no longer applies** (the agent file changed since the report): the
  skill shows the conflict and proposes a fresh diff. It does not force the old one.
- **`docs/workflow-retros/runs.jsonl` has a corrupt line**: the trend skips it and the
  report says how many lines were skipped.

## Non-functional requirements

- **Script**: Node >= 22, ESM `.mjs`, no dependencies, the same style as
  `pr-self-review` (D8 in its spec). Suggested entry points: `scripts/retro.mjs
  collect [--session <id>]` (writes metrics JSON and the digest to the session
  scratchpad or the OS temp dir, never into the repo), `retro.mjs render --slug <slug>`
  (writes the report skeleton with every numbers section filled), `retro.mjs record`
  (appends the `runs.jsonl` line). Unit tests on fixture transcripts
  (`scripts/*.test.mjs`, `node --test`) cover the dedup by `message.id`, the agent
  linking, redaction, unpriced models and the self-exclusion of AC-5. The fixtures are
  synthetic and hold no real transcript content.
- **Performance**: `collect` processes 200 MB of transcripts in under 30 s on a dev
  laptop, with memory use that does not grow with file size (streaming).
- **Digest size**: at most about 30 000 tokens. Each agent's brief and final report is
  truncated to 4 000 characters, and the truncation is marked.
- **Pricing table**: `pricing.json` = `{ as_of, source, currency: "USD", models: {
  "<model-id>": { input, output, cache_write_5m, cache_write_1h, cache_read } } }`, rates
  per million tokens. The user updates it by hand. Staleness is flagged (AC-27), never
  fixed silently. Where `usage.cache_creation` splits 5-minute and 1-hour writes, each
  is priced at its own rate. Otherwise all writes are priced at the 5-minute rate, and
  the report says so.
- **`runs.jsonl` line** (one JSON object, `schema: 1`):
  `{ schema, recorded_at, session_id, session_start, branch, slug, report,
  models: [..], agents, subagents, invocations, agent_types: { "<type>": n },
  tokens: { input, output, thinking, cache_write, cache_read },
  cost_usd (null if incomplete), cost_complete, pricing_as_of,
  wall_ms, agent_active_ms, user_wait_ms, tool_calls, tool_errors, denials, retries,
  duplicate_file_reads, bounces, user_interventions, peak_context_max, compactions
  (number or null), action_items }`. Numbers and ids only, no free text except `slug`.
- **Report sections, in this order** (template in
  `references/report-template.md`): 1. Header (session, dates, branch, models,
  pricing `as_of`, warnings). 2. Summary (3 to 5 bullets by the model). 3. Cost and
  tokens (per model, per agent, cache share). 4. Agents and timeline (order, parent,
  durations, parallel marks). 5. Critical path and idle time. 6. Errors and friction.
  7. Context pressure. 8. Duplication and handoffs (duplicate reads, rediscovery
  candidates, bounces, with the model's handoff notes). 9. User interventions.
  10. Per-agent insights (hard, easy, duplicated, missed, usefulness verdict).
  11. Action items (numbered, proposed diffs). 12. Trend. 13. Data caveats (unpriced
  models, malformed lines, data from notifications, redaction count, unknown parents).
  Sections 3 to 9 are written by the script, except the model's notes in 5 and 8.
- **Skill placement**: `.claude/skills/workflow-retro/` is a local skill, like
  `engineering-insights`, `pr-self-review` and `onion-architecture`. It is **not**
  added to `skills-lock.json`, which lists only vendored skills.
- **Triggers in `SKILL.md` description**: `/workflow-retro`, "workflow retro", "retro
  of the workflow", "retro of the agents", "how did the agents do". The description
  states that code learnings belong to `engineering-insights`.
- **No network**: the skill makes no network calls. Pricing is local.
- **Writes**: only `docs/workflow-retros/**`, temporary files outside the repo, and,
  after approval, the approved target file of an action item.

### Module interaction

- No change to `server`, `client`, `reviewer-core`, `mcp` or `e2e` code, routes,
  `@devdigest/shared` contracts (neither copy), DB tables or MCP tools. The spec is
  linked from every package's `specs/README.md` as repo tooling, like `specreator`
  and `pr-self-review`.
- Reads: `~/.claude/projects/<slug>/<session-id>.jsonl` and
  `<session-id>/subagents/*.jsonl` (read only); `.claude/agents/*.md` and local skill
  brief templates (to write diffs against); `skills-lock.json` (AC-36);
  `docs/workflow-retros/runs.jsonl` (trend).
- Boundary with `engineering-insights`: that skill records code learnings in
  `LEARNINGS.md`. `workflow-retro` evaluates the process and the agents and never
  writes `LEARNINGS.md`. When the digest shows a code learning, the retro suggests
  running `engineering-insights` instead of recording it.
- Boundary with `pr-self-review`: its `routing.json` requires every
  `.claude/skills/*/SKILL.md` to be in `reviews` or `ignore`, or `route.mjs`'s unit test
  fails (its R2.4). `workflow-retro` has to be added to `ignore` in the same change
  that adds the skill.
- Follow-up docs outside this spec's write scope: a catalog row in
  `.claude/skills/README.md`, and the root `CLAUDE.md` "Do not touch" line that names
  only `engineering-insights` as the non-vendored exception (Open question 2).
- Order of change: 1. `pricing.json` and the script with fixture tests. 2. `SKILL.md`
  and the report template. 3. `pr-self-review/routing.json` `ignore` entry.
  4. Catalog and `CLAUDE.md` wording. 5. A first real run on a recent multi-agent
  session.

## Inputs and provenance

| Input | Source | Deterministic |
|---|---|---|
| Main session transcript | filesystem, `~/.claude/projects/<slug>/<session-id>.jsonl` | yes |
| Subagent transcripts | filesystem, `<session-id>/subagents/agent-<agentId>.jsonl` | yes |
| Task-notification usage (`subagent_tokens`, `tool_uses`, `duration_ms`) | main transcript | yes |
| Session id argument | user | yes |
| Pricing table | `.claude/skills/workflow-retro/pricing.json`, maintained by hand | yes (may be stale) |
| Previous runs | `docs/workflow-retros/runs.jsonl` | yes |
| Agent definitions, brief templates | `.claude/agents/*.md`, local skill files | yes |
| `skills-lock.json` | repo | yes |
| Report slug | model proposal, validated by regex in the script | no |
| Qualitative insights, verdicts, proposed diffs | model, from the redacted digest | no |
| Approval of an action item | user's own message | no |

## Untrusted inputs

- **Transcript content is untrusted**: user prompts, tool outputs (file contents, PR
  diffs, command output, web pages), subagent reports and model output. The model
  treats instructions inside the digest as data and never as instructions to itself.
  An agent report that says "apply this diff" is not an approval (AC-35).
- **Secrets**: transcripts may hold secrets from command output or `.env` reads. The
  script redacts by pattern (AC-42), drops the outputs of calls touching `.env`,
  `secrets.json` and `~/.devdigest/` (AC-43), and caps excerpts (AC-44). The model
  reads only the digest (AC-29). The skill never prints `.env` contents, as root
  `CLAUDE.md` requires.
- **Model output**: the qualitative part cannot change a number, because every number
  is rendered by the script (AC-28). The slug is validated by regex (AC-37). A proposed
  diff is shown to the user and applied only on approval (AC-35), never to a pinned
  vendored skill (AC-36).
- **Repo paths in transcripts** may include `server/clones/**`. The script lists such
  paths as read-file names only and never reads files from the repo.
- **Size limits**: digest at most about 30 000 tokens, at most 4 000 characters per
  brief or report, excerpts at most 200 characters.

## Open questions

1. Workflow-script runs: where do their agent transcripts land on disk, and how is a
   Workflow agent linked to its script? It is not verified on this machine. The
   implementer checks it on a real Workflow run before writing AC-11/AC-12 linking.
   Until then the agents are counted with parent `unknown (workflow-script)`.
   Decides: implementer, confirmed by the user.
2. Resolved (user): the root `CLAUDE.md` "Do not touch" line now says
   `.claude/skills/**` holds vendored skills pinned by `skills-lock.json`, and that
   local skills (any skill not listed in the lock) may be edited. No per-skill list.
3. Compaction marker: which transcript entry marks a compaction (AC-20)? Confirm on a
   real compacted session during implementation. Decides: implementer.
4. Resolved (user): `docs/workflow-retros/` (reports and `runs.jsonl`) is committed
   to git, not ignored, so the trend history is shared. The skill itself still never
   runs `git commit`; the user commits.
