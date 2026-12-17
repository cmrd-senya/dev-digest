#!/usr/bin/env bash
# PreToolUse guard for the plan-verifier agent.
# The verifier writes exactly one kind of file: verification.md next to a spec.
#   <package>/specs/<feature>/verification.md   (package: client, server, reviewer-core, e2e, mcp)
#   specs/<feature>/verification.md
set -euo pipefail

input=$(cat)
file=$(printf '%s' "$input" | jq -r '.tool_input.file_path // .tool_input.notebook_path // empty')

if [[ -z "$file" ]]; then
  echo "plan-verifier: write refused, no file path in the tool call." >&2
  exit 2
fi

root="${CLAUDE_PROJECT_DIR:-$(pwd)}"
root="${root%/}"
abs=$(realpath -m -- "$file")
rel="${abs#"$root"/}"

if [[ "$rel" =~ ^(client|server|reviewer-core|e2e|mcp)/specs/[a-z0-9][a-z0-9-]*/verification\.md$ ]] \
  || [[ "$rel" =~ ^specs/[a-z0-9][a-z0-9-]*/verification\.md$ ]]; then
  exit 0
fi

echo "plan-verifier: write refused for $rel. This agent writes only verification.md next to a spec and never fixes code: report the gap instead." >&2
exit 2
