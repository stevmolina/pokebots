#!/usr/bin/env bash
# Prints the changed paths since the last commit of `main` whose CI run passed, one on each line.
# Exits 1 when it cannot know them. The caller then runs every lane.
#
# A lane that no later commit touched passed in that run, or in the run before it, so it needs no new
# run. Needs GH_TOKEN with `actions: read`, and works in a shallow checkout.
set -euo pipefail

green="$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=1" \
  --jq '.workflow_runs[0].head_sha // ""')"
[[ "$green" =~ ^[0-9a-f]{40}$ ]] || exit 1
# A rerun of an old run must not compare with a newer commit: it would test the wrong changes.
status="$(gh api "repos/$GITHUB_REPOSITORY/compare/$green...$GITHUB_SHA?per_page=1" --jq .status)"
[[ "$status" == ahead ]] || exit 1
git fetch --quiet --no-tags --depth=1 origin "$green"
git diff --name-only --no-renames "$green" HEAD
