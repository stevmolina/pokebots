#!/bin/bash
# The entrypoint of the session runner container (docker/session-runner.compose.yaml).
#
# The runner image is the server image: the same build is the authority for the
# provider runtimes, the `openbot` command and the GitHub tools. This entrypoint
# starts only the runner. It starts no Electron, no D-Bus session and no virtual
# display, so a runner needs no seccomp profile for the sandbox and no shared
# memory for Chromium.
#
# The runner keeps its own credentials. Its data folder is its own volume: the
# pairing token of `openbot runner join` and the sign-in of each provider live
# there and nowhere else. Never mount the data volume of a server or of the
# home into a runner.
#
# Modes (the first argument, or SESSION_RUNNER_MODE):
#   run    Start `openbot runner run`. This is the default.
#   probe  Run the capability probe and exit with its status.
#   <cmd>  Run that command as the runner user, for `join` and sign-in work.
#
# SESSION_RUNNER_PROBE: `warn` (the default) logs a failed probe and starts,
# `required` stops the start, `off` skips the probe.
set -euo pipefail
umask 077
export GIT_TERMINAL_PROMPT=0

fail() {
  echo "session-runner-runtime: $*" >&2
  exit 1
}

[ "$(id -u)" -ne 0 ] || fail "Run the runner image as its own user, not as root."
[ -n "${HOME:-}" ] || fail "HOME is not set. Start the container as the image user."
[ -w "$HOME" ] || fail "User $(id -u) cannot write to $HOME. Give the runner data volume to that user: chown -R $(id -u):$(id -g) <folder>"

# The runner state: the pairing files and the provider sign-ins. The folder is
# private, because a pairing token is a credential.
runner_state=${POKEBOTS_RUNNER_HOME:-${OPENBOT_RUNNER_HOME:-"$HOME/.openbot-runner"}}
mkdir -p "$runner_state"
chmod 0700 "$runner_state"

dir=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
probe="$dir/session-runner-runtime-probe"
[ -x "$probe" ] || probe="$dir/session-runner-runtime-probe.sh"
[ -x "$probe" ] || probe=$(command -v session-runner-runtime-probe || true)

run_probe() {
  [ -n "$probe" ] || fail "The capability probe is not in this image."
  "$probe" "$@"
}

mode=${1:-${SESSION_RUNNER_MODE:-run}}
case "$mode" in
  probe)
    if [ $# -gt 0 ]; then
      shift
    fi
    [ -n "$probe" ] || fail "The capability probe is not in this image."
    exec "$probe" "$@"
    ;;
  run)
    [ -n "${EXPECTED_REVISION:-}" ] && [ "${OPENBOT_IMAGE_REVISION:-}" = "$EXPECTED_REVISION" ] || fail "Image revision mismatch."
    command -v bun >/dev/null || fail "Install Bun in the independent runner volume."
    command -v openbot >/dev/null || fail "Missing runner command."
    case "${SESSION_RUNNER_PROBE:-warn}" in
      off) ;;
      required)
        run_probe || fail "The capability probe failed. The runner does not start."
        ;;
      warn)
        run_probe || echo "session-runner-runtime: the capability probe failed. The runner starts; a provider can be missing or signed out." >&2
        ;;
      *)
        fail "SESSION_RUNNER_PROBE must be warn, required or off."
        ;;
    esac
    # `exec`, so tini gives the stop signal to the runner, which ends its
    # sessions before it exits.
    exec openbot runner run
    ;;
  *)
    # A named command, such as `openbot runner join <home-url> --name <name>`
    # or a provider sign-in. The caller owns its arguments.
    exec "$@"
    ;;
esac
