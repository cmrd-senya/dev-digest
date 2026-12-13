# Experiment: API Contract Reviewer with and without skills

Fill this in after the runs and copy it into the PR description.

## Setup

- Repo / PR: `<owner/repo>#<n>`, a PR that renames a response field or moves or
  removes a route: <one line on what it changes>
- Agent: API Contract Reviewer, model `<model>`, same system prompt in both runs.
- Run A: no skills linked. Run B: `breaking-change`, `response-schema`,
  `semver-discipline`, `deprecation-policy` linked (the last one imported).

## Result

| | Without skills | With skills |
|---|---|---|
| Findings (C / W / S) | | |
| Removed/renamed route caught? | | |
| Renamed response field caught? | | |
| Deprecation / version bump mentioned? | | |
| Prompt tokens (skills block) | — | |
| Cost | | |

## Notable findings

- Without skills: …
- With skills: …

## Conclusion

<2–3 sentences: did the skills change what the reviewer sees, and at what cost?>
