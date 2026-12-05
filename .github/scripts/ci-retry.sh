#!/usr/bin/env bash
# Run a test command once. On failure, mark the job summary and run it once more.
# Usage: ci-retry.sh <lane> <command...>
# Example: ci-retry.sh "Browser smoke" xvfb-run -a bun run test:browser
set -uo pipefail

lane="${1:-E2E}"
if [[ $# -lt 2 ]]; then
  echo "ci-retry.sh: usage: ci-retry.sh <lane> <command...>" >&2
  exit 2
fi
shift

if "$@"; then
  exit 0
fi
status=$?

echo "RETRIED: $lane"
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  echo "RETRIED: $lane" >>"$GITHUB_STEP_SUMMARY"
fi

"$@"
