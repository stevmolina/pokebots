#!/usr/bin/env bash
# Tests how the Mac update job takes the app from GitHub (`build_cloud` in `scripts/custom-auto-update.sh`).
# It runs the real functions with a fake `gh`, a fake signer and temporary folders. macOS and Linux.
#   bash scripts/custom-auto-update-cloud-e2e.sh
set -uo pipefail
job="$(cd "$(dirname "$0")" && pwd)/custom-auto-update.sh"
root="$(mktemp -d)"
trap 'rm -rf "$root"' EXIT
export POKEBOTS_CLOUD_POLL=0.05
failed=0

mkdir -p "$root/app/Pokebots.app/Contents/MacOS"
printf '#!/bin/sh\n' >"$root/app/Pokebots.app/Contents/MacOS/Pokebots"
chmod +x "$root/app/Pokebots.app/Contents/MacOS/Pokebots"
ln -s MacOS "$root/app/Pokebots.app/Contents/Link"
tar -czf "$root/app.tar.gz" -C "$root/app" Pokebots.app

# case <name> <expected code> <expected calls> <answer per poll>... (the last answer repeats)
case_() {
  local name="$1" want="$2" want_calls="$3" code=0 calls
  shift 3
  rm -rf "$root/state" "$root/work"
  mkdir -p "$root/state" "$root/work/scripts"
  printf '%s\n' "$@" >"$root/answers"
  : >"$root/calls"
  echo 'echo sign >>"$CALLS"' >"$root/work/scripts/custom-build-install.sh"
  (
    source "$job"
    set +e
    state="$root/state" worktree="$root/work"
    export CALLS="$root/calls"
    gh() {
      case "$1 $2" in
        "api "*/artifacts*)
          # The app is there when the last answer said "app".
          [[ -f "$root/app-ready" ]] && echo 1 || echo 0
          ;;
        "api "*/jobs)
          # "failure" is a broken build; "failure nomac" got no machine.
          [[ -f "$root/no-machine" ]] && echo 0 || echo 1
          ;;
        "api "*"runs?branch=main"*) ;; # No other build: custom-auto-update-ready-e2e.sh tests that.
        "api "*)
          [[ "$2" == *"head_sha=abc"*"branch=main"*"event=push"* ]] || { echo badquery >>"$CALLS"; return 1; }
          local answer
          answer="$(head -n 1 "$root/answers")"
          (($(wc -l <"$root/answers") > 1)) && { tail -n +2 "$root/answers" >"$root/a" && mv "$root/a" "$root/answers"; }
          [[ "$answer" == offline ]] && return 1
          rm -f "$root/app-ready" "$root/no-machine"
          [[ "$answer" == *" nomac" ]] && { touch "$root/no-machine"; answer="${answer% nomac}"; }
          [[ "$answer" == *" app" ]] && { touch "$root/app-ready"; answer="${answer% app}"; }
          [[ "$answer" == none ]] || echo "$answer"
          ;;
        "run rerun") echo rerun >>"$CALLS" ;;
        "run download")
          echo download >>"$CALLS"
          [[ ! -f "$root/nodownload" ]] || return 1
          cp "$root/app.tar.gz" "$state/download/Pokebots.app.tar.gz"
          ;;
      esac
    }
    build_cloud abc >"$root/log" 2>&1
  ) || code=$?
  calls="$(tr '\n' ' ' <"$root/calls" | sed 's/ $//')"
  if [[ "$code" == "$want" && "$calls" == "$want_calls" ]] && { [[ "$want" != 0 ]] ||
    [[ -x "$root/work/dist-custom/mac-arm64/Pokebots.app/Contents/MacOS/Pokebots" &&
      -L "$root/work/dist-custom/mac-arm64/Pokebots.app/Contents/Link" ]]; }; then
    echo "ok  $name"
  else
    echo "FAIL $name: code $code (want $want), calls '$calls' (want '$want_calls')"
    cat "$root/log"
    failed=1
  fi
}

case_ "a finished build is downloaded and signed" 0 "download sign" "7 completed success app"
case_ "a running build is waited for" 0 "download sign" none "7 queued none" "7 in_progress none" "7 completed success app"
case_ "a short GitHub outage is waited out" 0 "download sign" offline offline "7 completed success app"
case_ "a failed build starts again once and then passes" 0 "rerun download sign" "7 completed failure" "7 queued none" "7 completed success app"
case_ "a build that fails twice is a failure, not a local build" 1 "rerun" "7 completed failure" "7 in_progress none" "7 completed failure"
case_ "the app is taken while the other machine still waits" 0 "download sign" "7 queued none" "7 in_progress none" "7 in_progress none app"
case_ "the app is taken when the other machine never came" 0 "download sign" "7 completed cancelled app"
case_ "a run that got no machine starts again each time" 0 "rerun rerun download sign" "7 completed cancelled" "7 queued none" "7 completed cancelled" "7 completed success app"
case_ "a failure without a machine is not a broken build" 0 "rerun rerun download sign" "7 completed failure nomac" "7 completed failure nomac" "7 completed success app"
case_ "an expired app: this Mac builds" 2 "" "7 completed success"
POKEBOTS_CLOUD_MISSING=1 case_ "no build of the commit: this Mac builds" 2 "" none
POKEBOTS_CLOUD_QUEUE=1 case_ "no free Mac at GitHub: this Mac builds" 2 "" "7 queued none"
POKEBOTS_CLOUD_OFFLINE=1 case_ "no network: a failure that the job tries again" 1 "" offline
(source "$job"; state="$root"; cp "$root/log" "$root/last-build.log"; transient_failure) || { echo "FAIL offline is not a network failure"; failed=1; }
touch "$root/nodownload"
case_ "no download: this Mac builds" 2 "download" "7 completed success app"
exit "$failed"
