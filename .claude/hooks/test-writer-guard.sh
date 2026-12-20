#!/usr/bin/env bash
# PreToolUse guard for the test-writer agent.
# The test writer writes tests and test support only:
#   <pkg>/src/**/*.test.ts(x)            (pkg: client, server, reviewer-core, mcp)
#   client/src/test/**                   (jsdom setup, render helpers, fixtures)
#   server/test/**, reviewer-core/test/**, mcp/test/**
#   e2e/specs/NN-<name>.flow.json
# Never production code, specs, plans, migrations, agent tooling, env files or lockfiles.
set -euo pipefail

input=$(cat)
file=$(printf '%s' "$input" | jq -r '.tool_input.file_path // .tool_input.notebook_path // empty')

if [[ -z "$file" ]]; then
  echo "test-writer: write refused, no file path in the tool call." >&2
  exit 2
fi

root="${CLAUDE_PROJECT_DIR:-$(pwd)}"
root="${root%/}"
abs=$(realpath -m -- "$file")
rel="${abs#"$root"/}"

if [[ "$rel" == "$abs" ]]; then
  echo "test-writer: write refused, $file is outside the project." >&2
  exit 2
fi

if [[ "$rel" =~ ^(client|server|reviewer-core|mcp)/src/.+\.test\.tsx?$ ]] \
  || [[ "$rel" =~ ^client/src/test/.+ ]] \
  || [[ "$rel" =~ ^(server|reviewer-core|mcp)/test/.+ ]] \
  || [[ "$rel" =~ ^e2e/specs/[0-9]{2}-[a-z0-9-]+\.flow\.json$ ]]; then
  exit 0
fi

echo "test-writer: write refused for $rel. This agent writes only tests and test support files; if production code needs a change, report it instead." >&2
exit 2
