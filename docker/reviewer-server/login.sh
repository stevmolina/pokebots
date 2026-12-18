#!/bin/sh
# Sign the reviewer container in with a one-time claim.
# The claim is read from stdin and is never printed.
# Run this from docker/reviewer-server after the stack is up.
set -eu

cd "$(dirname "$0")"

name=Reviewer
if [ -f identity.env ]; then
  parsed=$(sed -n 's/^REVIEWER_SERVER_NAME=//p' identity.env | head -n 1 | tr -d '\r')
  case $parsed in
    \"*\") parsed=$(printf '%s' "$parsed" | sed 's/^"//; s/"$//') ;;
    \'*\') parsed=$(printf '%s' "$parsed" | sed "s/^'//; s/'$//") ;;
  esac
  if [ -n "$parsed" ]; then
    name=$parsed
  fi
fi

length=$(printf '%s' "$name" | wc -c | tr -d ' ')
if [ "$length" -lt 6 ] || [ "$length" -gt 32 ]; then
  echo "The server name must be 6 to 32 characters." >&2
  exit 1
fi
case $name in
  *[[:cntrl:]]*)
    echo "The server name has a control character." >&2
    exit 1
    ;;
esac

# The CLI handles input validation. Keep claim and account output off the console.
if ! docker compose exec -T openbot openbot login --claim --name "$name" >/dev/null 2>&1; then
  echo "Reviewer sign-in failed. Check the server status privately before retrying." >&2
  exit 1
fi
