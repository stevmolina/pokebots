#!/bin/bash
# Repeatable capability probe for a session runner container.
#
# The probe checks program versions, sign-in when supported,
# and GitHub reachability. It writes JSON to stdout and a
# human summary to stderr. It never prints a credential value: an environment
# variable is reported as `set` or `unset` only, and every child command runs
# with its output dropped, as `defaultCheckReadiness` does in
# src/main/session-runner-metrics.ts.
#
# Use:
#   session-runner-runtime-probe.sh [--require a,b,c] [--timeout seconds]
#
# Exit status: 0 when every required capability is ready, 1 when one is not,
# 2 on a usage error. With no `--require`, all five providers and GitHub are
# required.
set -uo pipefail
umask 077
export GIT_TERMINAL_PROMPT=0

TIMEOUT=15
REQUIRE=""

while [ $# -gt 0 ]; do
  case "$1" in
    --require)
      [ $# -ge 2 ] || { echo "session-runner-runtime-probe: --require needs a value" >&2; exit 2; }
      [[ "$2" =~ ^(codex|claude|muse|grok|antigravity|github)(,(codex|claude|muse|grok|antigravity|github))*$ ]] || exit 2
      REQUIRE=$2
      shift 2
      ;;
    --timeout)
      [ $# -ge 2 ] || { echo "session-runner-runtime-probe: --timeout needs a value" >&2; exit 2; }
      case "$2" in
        '' | 0* | *[!0-9]*) echo "session-runner-runtime-probe: --timeout must be a positive integer" >&2; exit 2 ;;
      esac
      TIMEOUT=$2
      shift 2
      ;;
    -h | --help)
      echo "Use: session-runner-runtime-probe.sh [--require codex,claude,muse,grok,antigravity,github] [--timeout seconds]" >&2
      exit 0
      ;;
    *)
      echo "session-runner-runtime-probe: unknown option" >&2
      exit 2
      ;;
  esac
done

# run_check <command...>: 0 when the command exits 0 before the timeout.
# Output is dropped. A missing `timeout` command fails closed.
run_check() {
  command -v timeout >/dev/null 2>&1 || return 1
  timeout --signal=TERM --kill-after=5 "$TIMEOUT" "$@" >/dev/null 2>&1
}

# version_of <command...>: the first version-shaped token of `--version`, or
# empty. The text comes from the program, never from the environment.
version_of() {
  command -v timeout >/dev/null 2>&1 || return 0
  local out
  out=$(timeout --signal=TERM --kill-after=5 "$TIMEOUT" "$@" --version 2>/dev/null | head -c 4096) || true
  printf '%s' "$out" | grep -Eo '[0-9]+\.[0-9]+\.[0-9]+(-R[0-9]+(\.[0-9]+)?)?' | head -n 1
}

# first_on_path <name...>: the first name that resolves on PATH.
first_on_path() {
  local name
  for name in "$@"; do
    if command -v "$name" >/dev/null 2>&1; then
      printf '%s' "$name"
      return 0
    fi
  done
  return 1
}

json_escape() {
  printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'
}

# probe_provider <id> <binary|empty> <auth command...>
# Prints "<ready:true|false> <version>" on stdout.
probe_provider() {
  local id=$1 binary=$2
  shift 2
  if [ -z "$binary" ]; then
    printf 'false '
    return 0
  fi
  local version
  version=$(version_of "$binary")
  if [ -z "$version" ]; then
    printf 'false '
    return 0
  fi
  if [ $# -gt 0 ]; then
    if run_check "$@" >/dev/null 2>&1; then
      printf 'true %s' "$version"
    else
      printf 'false %s' "$version"
    fi
  else
    # No safe non-interactive sign-in check is known for this provider. A
    # program that answers `--version` is present; sign-in stays unconfirmed.
    printf 'null %s' "$version"
  fi
}

# The five providers of this task. Binary names and sign-in checks follow the
# resolvers in src/backend/cli.ts and the readiness checks in
# src/main/session-runner-metrics.ts. Antigravity is never taken from the IDE
# command of the same name: the override wins, then the managed names.
CODEX_BIN=${POKEBOTS_CODEX_PATH:-${OPENBOT_CODEX_PATH:-$(first_on_path codex || true)}}
CLAUDE_BIN=${POKEBOTS_CLAUDE_PATH:-${OPENBOT_CLAUDE_PATH:-$(first_on_path claude || true)}}
MUSE_BIN=$(first_on_path muse || true)
GROK_BIN=$(first_on_path grok || true)
ANTIGRAVITY_BIN=${POKEBOTS_ANTIGRAVITY_PATH:-${OPENBOT_ANTIGRAVITY_PATH:-$(first_on_path agy || true)}}

if [ -n "$CODEX_BIN" ]; then
  read -r CODEX_READY CODEX_VERSION <<<"$(probe_provider codex "$CODEX_BIN" "$CODEX_BIN" login status)"
else
  read -r CODEX_READY CODEX_VERSION <<<"$(probe_provider codex "")"
fi
if [ -n "$CLAUDE_BIN" ]; then
  read -r CLAUDE_READY CLAUDE_VERSION <<<"$(probe_provider claude "$CLAUDE_BIN" "$CLAUDE_BIN" auth status)"
else
  read -r CLAUDE_READY CLAUDE_VERSION <<<"$(probe_provider claude "")"
fi
read -r MUSE_READY MUSE_VERSION <<<"$(probe_provider muse "$MUSE_BIN")"
read -r GROK_READY GROK_VERSION <<<"$(probe_provider grok "$GROK_BIN")"
read -r ANTIGRAVITY_READY ANTIGRAVITY_VERSION <<<"$(probe_provider antigravity "$ANTIGRAVITY_BIN")"

# GitHub reachability uses the same public probe as the runner heartbeat. It
# proves connectivity only, not write access. Tool access through the GitHub
# MCP connection is mediated by the home for trusted Claude and Codex runner
# sessions (src/backend/session-runner/home-mcp.ts); a direct token is an
# independent fallback and is reported as set or unset only.
GITHUB_READY=false
if run_check git ls-remote https://github.com/git/git.git HEAD; then
  GITHUB_READY=true
fi
GH_READY=false
if command -v gh >/dev/null 2>&1 && run_check gh auth status; then
  GH_READY=true
fi
GH_TOKEN_STATE=unset
if [ -n "${GH_TOKEN:-}" ] || [ -n "${GITHUB_TOKEN:-}" ]; then
  GH_TOKEN_STATE=set
fi

required_ready=true
is_required() {
  case ",${REQUIRE:-codex,claude,muse,grok,antigravity,github}," in
    *",$1,"*) return 0 ;;
    *) return 1 ;;
  esac
}
check_required() {
  if is_required "$1" && [ "$2" != "true" ]; then
    required_ready=false
  fi
}
check_required codex "$CODEX_READY"
check_required claude "$CLAUDE_READY"
check_required muse "$MUSE_READY"
check_required grok "$GROK_READY"
check_required antigravity "$ANTIGRAVITY_READY"
check_required github "$GITHUB_READY"

provider_json() {
  printf '"%s":{"ready":%s,"version":"%s"}' "$1" "$2" "$(json_escape "${3:-}")"
}

printf '{'
printf '"probe":"session-runner-runtime","version":1,'
printf '"providers":{'
provider_json codex "$CODEX_READY" "${CODEX_VERSION:-}"
printf ','
provider_json claude "$CLAUDE_READY" "${CLAUDE_VERSION:-}"
printf ','
provider_json muse "$MUSE_READY" "${MUSE_VERSION:-}"
printf ','
provider_json grok "$GROK_READY" "${GROK_VERSION:-}"
printf ','
provider_json antigravity "$ANTIGRAVITY_READY" "${ANTIGRAVITY_VERSION:-}"
printf '},'
printf '"github":{"ready":%s,"ghCliReady":%s,"token":"%s","mcp":null},' \
  "$GITHUB_READY" "$GH_READY" "$GH_TOKEN_STATE"
printf '"ready":%s' "$required_ready"
printf '}\n'

{
  echo "codex: $CODEX_READY ${CODEX_VERSION:-}"
  echo "claude: $CLAUDE_READY ${CLAUDE_VERSION:-}"
  echo "muse: $MUSE_READY ${MUSE_VERSION:-}"
  echo "grok: $GROK_READY ${GROK_VERSION:-}"
  echo "antigravity: $ANTIGRAVITY_READY ${ANTIGRAVITY_VERSION:-}"
  echo "github: $GITHUB_READY (gh: $GH_READY, token: $GH_TOKEN_STATE)"
} >&2

if [ "$required_ready" = "true" ]; then
  exit 0
fi
exit 1
