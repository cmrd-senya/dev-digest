#!/usr/bin/env bash
# PreToolUse guard for the specreator agent (specs/specreator/spec.md, AC-9).
# The agent may write only feature specs and the package spec indexes:
#   <package>/specs/<feature>/spec.md   (package: client, server, reviewer-core, mcp)
#   specs/<feature>/spec.md
#   <package>/specs/README.md, specs/README.md   (link table rows)
# Everything else (plan.md, code, config, CLAUDE.md) is refused with exit 2,
# which blocks the tool call and shows the reason to the agent.
set -euo pipefail

input=$(cat)
file=$(printf '%s' "$input" | jq -r '.tool_input.file_path // .tool_input.notebook_path // empty')

if [[ -z "$file" ]]; then
  echo "specreator: write refused, no file path in the tool call." >&2
  exit 2
fi

root="${CLAUDE_PROJECT_DIR:-$(pwd)}"
root="${root%/}"
abs=$(realpath -m -- "$file")
rel="${abs#"$root"/}"

if [[ "$rel" == "$abs" ]]; then
  echo "specreator: write refused, $file is outside the project." >&2
  exit 2
fi

pkg='(client|server|reviewer-core|mcp)'
feature='[a-z0-9][a-z0-9-]*'

if [[ "$rel" =~ ^${pkg}/specs/${feature}/spec\.md$ ]] \
  || [[ "$rel" =~ ^specs/${feature}/spec\.md$ ]] \
  || [[ "$rel" =~ ^(${pkg}/)?specs/README\.md$ ]]; then
  exit 0
fi

echo "specreator: write refused for $rel. This agent writes only <package>/specs/<feature>/spec.md, specs/<feature>/spec.md, <package>/specs/README.md or specs/README.md. Report any other change to the user instead." >&2
exit 2
