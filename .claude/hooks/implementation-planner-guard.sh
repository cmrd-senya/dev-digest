#!/usr/bin/env bash
# PreToolUse guard for the implementation-planner agent.
# The planner may write exactly one kind of file: a feature's plan.md, next to its spec.
#   <package>/specs/<feature>/plan.md   (package: client, server, reviewer-core, e2e, mcp)
#   specs/<feature>/plan.md
# Everything else (spec.md, specs/README.md, code, config) is refused with exit 2,
# which blocks the tool call and shows the reason to the agent.
set -euo pipefail

input=$(cat)
file=$(printf '%s' "$input" | jq -r '.tool_input.file_path // .tool_input.notebook_path // empty')

if [[ -z "$file" ]]; then
  echo "implementation-planner: write refused, no file path in the tool call." >&2
  exit 2
fi

root="${CLAUDE_PROJECT_DIR:-$(pwd)}"
root="${root%/}"
abs=$(realpath -m -- "$file")
rel="${abs#"$root"/}"

if [[ "$rel" == "$abs" ]]; then
  echo "implementation-planner: write refused, $file is outside the project." >&2
  exit 2
fi

if [[ "$rel" =~ ^(client|server|reviewer-core|e2e|mcp)/specs/[a-z0-9][a-z0-9-]*/plan\.md$ ]] \
  || [[ "$rel" =~ ^specs/[a-z0-9][a-z0-9-]*/plan\.md$ ]]; then
  exit 0
fi

echo "implementation-planner: write refused for $rel. This agent writes only <package>/specs/<feature>/plan.md or specs/<feature>/plan.md. It never edits spec.md, specs/README.md or code: report the needed change to the user instead." >&2
exit 2
