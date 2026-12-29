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
          if [[ -f "$root/reset" ]]; then rm "$root/reset"; return 1; fi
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
case_ "the app is taken while the other machine still waits" 0 "download sign" "7 queued none" "7 in_progress none" "7 in_progress none app"
case_ "the app is taken when the other machine never came" 0 "download sign" "7 completed cancelled app"
case_ "an expired app: this Mac builds" 2 "" "7 completed success"
POKEBOTS_CLOUD_QUEUE=1 case_ "no free Mac at GitHub: this Mac builds" 2 "" "7 queued none"
POKEBOTS_CLOUD_QUEUE=1 case_ "a running build also has a deadline" 2 "" "7 in_progress none"
POKEBOTS_CLOUD_QUEUE=1 case_ "missing run" 2 "" none
POKEBOTS_CLOUD_QUEUE=1 case_ "API offline" 2 "" offline
case_ "a failed run uses this Mac" 2 "" "7 completed failure"
touch "$root/reset"
case_ "a reset gets one retry" 0 "download download sign" "7 completed success app"
touch "$root/nodownload"
case_ "no download: this Mac builds" 2 "download download" "7 completed success app"
# Exercise the real timeout with a blocked executable, without network or signing credentials.
(
  source "$job"
  state="$root/state" worktree="$root/work"
  mkdir -p "$root/bin"
  printf '%s\n' '#!/bin/sh' 'echo "$1" >>"$CALLS"' 'exec sleep 120' >"$root/bin/gh"
  chmod +x "$root/bin/gh"
  export PATH="$root/bin:$PATH" CALLS="$root/stalls"
  start=$SECONDS
  code=0
  build_cloud abc || code=$?
  elapsed=$((SECONDS - start))
  echo "Blocked API: ${elapsed}s, result $code"
  [[ "$code" == 2 && "$elapsed" -ge 29 && "$elapsed" -le 33 ]] || exit 1
  start=$SECONDS
  download_end=$((SECONDS + 60))
  download_app 7 fake "$root/download" && exit 1
  elapsed=$((SECONDS - start))
  echo "Blocked download with retry: ${elapsed}s"
  [[ "$(grep -c '^run$' "$CALLS")" == 2 && "$elapsed" -ge 59 && "$elapsed" -le 63 ]] || exit 1
  # Only seven seconds left. The first attempt must leave time for the second.
  printf '%s\n' '#!/bin/sh' 'echo late >>"$CALLS"' '[ "$(grep -c late "$CALLS")" = 2 ] || exec sleep 120' >"$root/bin/gh"
  download_end=$((SECONDS + 7))
  download_app 7 fake "$root/download" || exit 1
  [[ "$(grep -c late "$CALLS")" == 2 ]] || exit 1
  echo "ok  a late download retains a retry"
) || failed=1
exit "$failed"
