#!/bin/sh
# Wakes an agent of Pokebots through one of its routines, and confirms that the turn started
# (docs/automation.md). It needs only a POSIX shell and curl. Pokebots copies it to its automation
# folder. It reads the address and the token there for each request, so a restart does not stop it,
# and it never prints the token.
usage() {
  cat >&2 <<'USAGE'
Usage: sh wake.sh <agentId> <routineId> <key> <payload> [waitId]

<key> names one event (at most 128 characters). Use the same key to send the same event again.

Exit codes: 0 the turn started, 1 the run failed or was cancelled, 2 wrong command line,
4 queued, but not started in time (it stays in the queue), 5 not accepted in time: send it again
with the same key, 6 Pokebots refused the event.

WAKE_SEND_SECONDS and WAKE_START_SECONDS (1800 each) limit the two steps, and WAKE_REQUEST_SECONDS
(30) limits one request.
USAGE
  exit 2
}

[ $# -ge 4 ] && [ $# -le 5 ] && [ -n "$3" ] || usage
# An ID with another character is a placeholder that nobody filled in.
case "$1" in '' | *[!A-Za-z0-9._:-]*) usage ;; esac
case "$2" in '' | *[!A-Za-z0-9._:-]*) usage ;; esac
case "$5" in *[!A-Za-z0-9._:-]*) usage ;; esac

dir=${POKEBOTS_AUTOMATION_DIR:-${OPENBOT_AUTOMATION_DIR:-$(dirname "$0")}}
request_seconds=${WAKE_REQUEST_SECONDS:-30}
newline='
'

now() { date +%s; }

# The text as the inside of a JSON string. Other control characters become spaces.
json() {
  printf '%s' "$1" | LC_ALL=C tr '\000-\011\013-\037' ' ' | LC_ALL=C sed 's/\\/\\\\/g; s/"/\\"/g' |
    LC_ALL=C awk 'NR > 1 { printf "\\n" } { printf "%s", $0 }'
}

# request <path> [body]: sets $status (000 without an answer) and $answer.
request() {
  url=$(cat "$dir/url" 2>/dev/null)
  if [ -z "$url" ]; then
    status=000
    answer=
    return
  fi
  if [ $# -gt 1 ]; then
    reply=$(printf '%s' "$2" | curl -s --noproxy '*' --max-time "$request_seconds" -w '\n%{http_code}' -H "@$dir/headers" \
      -H 'Content-Type: application/json' --data-binary @- "$url$1" 2>/dev/null)
  else
    reply=$(curl -s --noproxy '*' --max-time "$request_seconds" -w '\n%{http_code}' -H "@$dir/headers" "$url$1" 2>/dev/null)
  fi
  # A request that times out after the headers has a status, but no complete answer.
  [ $? -eq 0 ] || reply="${newline}000"
  status=${reply##*"$newline"}
  answer=${reply%"$newline"*}
}

# field <name>: the text of one string field of $answer.
field() { printf '%s\n' "$answer" | sed -n "s/.*\"$1\":\"\\([^\"]*\\)\".*/\\1/p"; }

# pause <deadline> <longest>: waits $delay, then doubles it. Fails after the deadline.
pause() {
  left=$(($1 - $(now)))
  [ "$left" -gt 0 ] || return 1
  [ "$delay" -le "$left" ] || delay=$left
  sleep "$delay"
  delay=$((delay * 2))
  [ "$delay" -le "$2" ] || delay=$2
}

body="{\"idempotencyKey\":\"$(json "$3")\",\"payload\":\"$(json "$4")\""
[ -z "$5" ] || body="$body,\"waitId\":\"$5\""
body="$body}"

deadline=$(($(now) + ${WAKE_SEND_SECONDS:-1800}))
delay=1
while :; do
  request "/v1/agents/$1/routines/$2/run" "$body"
  [ "$status" != 202 ] || break
  case "$status:$answer" in
    409:*'"code":"key-reused"'* | 400:* | 403:* | 404:* | 413:* | 415:*)
      echo "refused: HTTP $status $(field error)" >&2
      exit 6
      ;;
  esac
  # No answer, a restart, the hourly limit or an agent that takes no run now: the same key is safe.
  pause "$deadline" 60 || {
    echo "not accepted: HTTP $status $(field error). Send it again with the same key." >&2
    exit 5
  }
done
delivery=$(field deliveryId)
echo "queued: run $(field runId) delivery ${delivery:-none}"
if [ -z "$delivery" ]; then
  # The host ended the run with no turn: a chat watch, or a routine that skips at the usage limit.
  state=$(field status)
  echo "ended: $state"
  [ "$state" = succeeded ] && exit 0
  exit 1
fi

deadline=$(($(now) + ${WAKE_START_SECONDS:-1800}))
delay=1
while :; do
  request "/v1/agents/$1/deliveries/$delivery"
  if [ "$status" = 200 ]; then
    state=$(field status)
    case "$state" in
      completed)
        echo "ended: completed, turn $(field turnId)"
        exit 0
        ;;
      failed | interrupted | cancelled)
        echo "ended: $state $(field error)" >&2
        exit 1
        ;;
    esac
    if [ "$state" = running ] || [ -n "$(field turnId)" ]; then
      echo "started: turn $(field turnId)"
      exit 0
    fi
  elif [ "$status" = 404 ]; then
    echo "ended: the delivery is gone" >&2
    exit 1
  fi
  pause "$deadline" 15 || {
    echo "not started yet: the delivery stays in the queue" >&2
    exit 4
  }
done
