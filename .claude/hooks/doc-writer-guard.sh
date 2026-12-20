#!/usr/bin/env bash
# PreToolUse guard for the doc-writer agent.
# The doc writer writes documentation only:
#   docs/(features|research|audits|agent-prompts)/**/*.md
#   <pkg>/docs/**/*.md                   (pkg: client, server, reviewer-core, mcp, e2e)
#   <pkg>/README.md
# Never specs, plans, verification reports, CLAUDE.md, LEARNINGS.md, agent tooling or code.
set -euo pipefail

input=$(cat)
file=$(printf '%s' "$input" | jq -r '.tool_input.file_path // .tool_input.notebook_path // empty')

if [[ -z "$file" ]]; then
  echo "doc-writer: write refused, no file path in the tool call." >&2
  exit 2
fi

root="${CLAUDE_PROJECT_DIR:-$(pwd)}"
root="${root%/}"
abs=$(realpath -m -- "$file")
rel="${abs#"$root"/}"

if [[ "$rel" == "$abs" ]]; then
  echo "doc-writer: write refused, $file is outside the project." >&2
  exit 2
fi

deny() {
  echo "doc-writer: write refused for $rel ($1). Report the needed change instead." >&2
  exit 2
}

[[ "$rel" =~ (^|/)(spec|plan|verification)\.md$ ]] && deny "specs, plans and verification reports have their own agents"
[[ "$rel" =~ (^|/)(CLAUDE|LEARNINGS)\.md$ ]] && deny "CLAUDE.md is hand-maintained; LEARNINGS.md belongs to engineering-insights"

if [[ "$rel" =~ ^docs/(features|research|audits|agent-prompts)/.+\.md$ ]] \
  || [[ "$rel" =~ ^(client|server|reviewer-core|mcp|e2e)/docs/.+\.md$ ]] \
  || [[ "$rel" =~ ^(client|server|reviewer-core|mcp|e2e)/README\.md$ ]]; then
  exit 0
fi

deny "this agent writes only under docs/, <pkg>/docs/ and package README.md files"
