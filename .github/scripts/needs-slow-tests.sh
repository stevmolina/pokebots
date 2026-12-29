#!/usr/bin/env bash
# Reads changed paths on stdin, one on each line. Exits 0 when a pull request with these paths must
# pass the slow tests before it merges, and 1 when the slow tests can run on `main` after the merge.
#
# Slow before the merge: what is hard to undo, or what a released app or phone speaks. That is the
# database, the account service and its sign-in, the Team API and its clients, Signal, the runner
# protocol, the dependencies, and this CI itself. `ci.yml` and `red-main-suspects.sh` use this file.
set -euo pipefail

sensitive='^src/backend/(migrations|database|released-schemas)/|migration|^scripts/released-'
sensitive+='|^apps/(auth-api|site-router)/|^remote/'
sensitive+='|^src/main/team-api/|^packages/team-client/'
sensitive+='|^packages/contracts/(package\.json|src/(team-protocol|signal-protocol)/|src/(team-api-routes|runner-protocol|runner-front-protocol)\.ts)'
sensitive+='|^(bun\.lock|bunfig\.toml|\.nvmrc)$|^patches/'
sensitive+='|^\.github/(workflows/ci\.yml$|scripts/|actions/)'

# `grep -q` can stop before it reads all of stdin, and `pipefail` then fails the caller's pipe.
grep -E "$sensitive" >/dev/null
