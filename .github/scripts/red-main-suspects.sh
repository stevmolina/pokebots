#!/usr/bin/env bash
# Prints the commits that can have turned `main` red, one SHA on each line.
#
#   red-main-suspects.sh <last green SHA> <failed SHA>
#
# One CI run on `main` tests all the commits merged since the run before it. A commit whose pull
# request passed the slow tests is not a suspect while another commit skipped them. When no commit
# skipped them, all are suspects. Needs the full git history.
set -euo pipefail

green="$1"
failed="$2"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

commits="$(git rev-list --first-parent --reverse "$green..$failed")"
skipped=""
for commit in $commits; do
  if ! git diff --name-only --no-renames "$commit^1" "$commit" | bash "$here/needs-slow-tests.sh"; then
    skipped+="$commit"$'\n'
  fi
done
if [[ -n "$skipped" ]]; then
  printf '%s' "$skipped"
elif [[ -n "$commits" ]]; then
  printf '%s\n' "$commits"
fi
