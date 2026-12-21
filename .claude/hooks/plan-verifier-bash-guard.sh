#!/usr/bin/env bash
# PreToolUse guard for the plan-verifier agent's Bash tool.
# The verifier uses Bash only to run checks (typecheck, tests, lint) and read git
# state. Anything that can change the working tree, git state, dependencies or
# the database is refused. Its single allowed write (verification.md) goes
# through the Write tool and plan-verifier-guard.sh.
set -euo pipefail

input=$(cat)
cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // empty')

if [[ -z "$cmd" ]]; then
  echo "plan-verifier: bash refused, no command in the tool call." >&2
  exit 2
fi

deny() {
  echo "plan-verifier: bash refused ($1). This agent only runs checks and reads state; report the gap instead." >&2
  exit 2
}

# Output redirection to a file. Allowed: 2>&1, >&2, >/dev/null, 2>/dev/null.
stripped=$(printf '%s' "$cmd" | sed -E 's/[0-9]*>&[0-9]+//g; s#[0-9]*>>?[[:space:]]*/dev/null##g')
[[ "$stripped" == *">"* ]] && deny "output redirection to a file"

# Commands and flags that write files.
if printf '%s' "$cmd" | grep -Eq '(^|[;&|(`[:space:]])(rm|rmdir|mv|cp|touch|mkdir|chmod|chown|ln|truncate|dd|tee|install|patch|unlink)([[:space:]]|$)'; then
  deny "file-changing command"
fi
printf '%s' "$cmd" | grep -Eq '(sed|perl|ruby)[[:space:]]+(-[a-zA-Z]*[[:space:]]+)*-[a-zA-Z]*i' && deny "in-place edit"
printf '%s' "$cmd" | grep -Eq '(python3?|node)[[:space:]]+-(c|e)[[:space:]]' && deny "inline interpreter script"

# Git: read-only subcommands only.
if printf '%s' "$cmd" | grep -Eq '(^|[;&|(`[:space:]])git[[:space:]]+(-C[[:space:]]+[^[:space:]]+[[:space:]]+)?(add|commit|checkout|switch|restore|reset|rebase|merge|cherry-pick|revert|stash|push|pull|fetch|clean|rm|mv|apply|am|tag|branch[[:space:]]+-[dDmM]|worktree|config|update-ref|gc)([[:space:]]|$)'; then
  deny "git command that changes state"
fi

# Package managers, migrations, formatters with --write/--fix, containers.
if printf '%s' "$cmd" | grep -Eq '(pnpm|npm|yarn|npx)[[:space:]]+(install|i|add|remove|rm|uninstall|update|up|link|ci|dedupe|prune|publish)([[:space:]]|$)'; then
  deny "dependency change"
fi
printf '%s' "$cmd" | grep -Eq 'db:(migrate|generate|push|seed)|drizzle-kit[[:space:]]+(generate|migrate|push|drop)' && deny "schema or database change"
printf '%s' "$cmd" | grep -Eq '(--write|--fix)([[:space:]=]|$)|vitest[^;&|]*[[:space:]]-u([[:space:]]|$)|--update(Snapshot)?([[:space:]]|$)' && deny "auto-fix or snapshot update"
printf '%s' "$cmd" | grep -Eq '(^|[;&|(`[:space:]])docker([[:space:]]|$)' && deny "container change"

exit 0
