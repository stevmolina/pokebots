#!/usr/bin/env bash
# Tests which GitHub build the Mac update job takes when merges come faster than builds. It runs the
# real job (`scripts/custom-auto-update.sh`) on temporary Git repositories with a fake `gh`.
#   bash scripts/custom-auto-update-ready-e2e.sh
set -uo pipefail
job="$(cd "$(dirname "$0")" && pwd)/custom-auto-update.sh"
root="$(mktemp -d)"
trap 'rm -rf "$root"' EXIT
failed=0
export root job POKEBOTS_CLOUD_POLL=0.05 POKEBOTS_REPO="$root/source" POKEBOTS_AUTOUPDATE_STATE="$root/state"

git init -q -b main "$root/remote"
cd "$root/remote" || exit 1
git config user.email test@example.com && git config user.name Test
mkdir -p src scripts
cp "$job" scripts/custom-auto-update.sh
cat >scripts/custom-build-install.sh <<'BUILD'
case "$1" in
  --unsigned)
    echo local >>"$root/calls"
    mkdir -p dist-custom/mac-arm64
    tar -xzf "$root/app.tar.gz" -C dist-custom/mac-arm64 ;;
  --sign) touch "$2/Contents/.signed" ;;
  *) exit 1 ;;
esac
BUILD
mkdir "$root/bin"
printf '%s\n' '#!/bin/sh' 'exit 0' >"$root/bin/gh"
chmod +x "$root/bin/gh"
export PATH="$root/bin:$PATH"
commit() { echo "$1" >"$2" && git add -A && git commit -qm "$1" && git rev-parse HEAD; }
old="$(commit old src/a)"
one="$(commit one src/a)"
two="$(commit two src/a)"
docs="$(commit docs README.md)"
three="$(commit three src/a)"
git clone -q "$root/remote" "$root/source"

mkdir -p "$root/app/Pokebots.app/Contents/MacOS"
echo '<plist/>' >"$root/app/Pokebots.app/Contents/Info.plist"
printf '#!/bin/sh\n' >"$root/app/Pokebots.app/Contents/MacOS/Pokebots"
chmod +x "$root/app/Pokebots.app/Contents/MacOS/Pokebots"
tar -czf "$root/app.tar.gz" -C "$root/app" Pokebots.app

cat >"$root/driver.sh" <<'D'
source "$job"
setup_path() { :; }
fetch_main() { git -C "$source_repo" fetch -q "$root/remote" '+refs/heads/main:refs/remotes/origin/main'; }
codesign() { [[ -f "${@: -1}/Contents/.signed" ]]; }
# "$root/runs" has a line "id commit status" for each run, newest first. A completed run has the app.
gh() {
  case "$1 $2" in
    "api "*head_sha=*)
      local sha="${2#*head_sha=}"
      awk -v sha="${sha%%&*}" '$2 == sha { print $1, $3, ($3 == "completed" ? "success" : "none") }' "$root/runs" ;;
    "api "*/artifacts*) grep -q "^$(sed 's/.*runs\/\([0-9]*\)\/.*/\1/' <<<"$2") .* completed" "$root/runs" && echo 1 || echo 0 ;;
    "api "*/runs*) awk '$3 != "queued" { print $1, $2 }' "$root/runs" ;;
    "run download") echo "take $3" >>"$root/calls"; cp "$root/app.tar.gz" "$state/download/Pokebots.app.tar.gz" ;;
  esac
}
main
D

# case_ <name> <expected offer> <expected calls>; reads the runs from stdin
case_() {
  rm -rf "$root/state" "$root/calls" "$root/polls"
  git -C "$root/source" worktree prune
  mkdir -p "$root/state" && echo "$old" >"$root/state/installed-commit" && touch "$root/calls"
  cat >"$root/runs"
  POKEBOTS_CLOUD_QUEUE=2 bash "$root/driver.sh" || failed=1
  local offer calls
  offer="$(cat "$root/state/staged-commit" 2>/dev/null)"
  calls="$(tr '\n' ' ' <"$root/calls" | sed 's/ $//')"
  if [[ "$offer" == "$2" && "$calls" == "$3" ]]; then echo "ok  $1"; else
    echo "FAIL $1: offer '$offer' (want '$2'), calls '$calls' (want '$3')"
    cat "$root/state/update.log"
    failed=1
  fi
}

case_ "the newest commit is ready: only that one is taken" "$three" "take 4" <<<"4 $three completed
2 $two completed
1 $one completed"
case_ "an older artifact does not delay a local build" "$three" "local" <<<"4 $three queued
3 $docs completed
2 $two completed
1 $one completed"
# GitHub builds no app for a commit of only docs: the app change under it is the one to take.
git -C "$root/remote" reset -q --hard "$docs"
case_ "a docs commit on top: the app change under it is taken" "$two" "take 2" <<<"2 $two completed
1 $one completed"
old="$two" case_ "a docs commit on top of the installed app: nothing to build" "" "" <<<"2 $two completed"
git -C "$root/remote" reset -q --hard "$one" && git -C "$root/source" update-ref refs/remotes/origin/main "$one"
# Advance main inside the download, before the job publishes its offer.
export two
sed -i.bak 's|echo "take \$3"|git -C "$root/remote" reset -q --hard "$two"; echo "take $3"|' "$root/driver.sh"
case_ "a merge during download waits for the next run" "$one" "take 1" <<<"2 $two completed
1 $one completed"
bash "$root/driver.sh"
[[ "$(cat "$root/state/staged-commit")" == "$two" ]] || failed=1
# Exercise the old plist without touching a loaded job. Use real plutil on macOS.
(
  source "$job"
  HOME="$root/home"
  state="$HOME/.local/state/pokebots-autoupdate"
  plist="$HOME/Library/LaunchAgents/app.pokebots.autoupdate.plist"
  mkdir -p "$(dirname "$plist")"
  if [[ "$(uname -s)" != Darwin ]]; then
    plutil() {
      case "$1 $2" in
        "-extract StartInterval") sed -n 's/.*<integer>\([0-9]*\)<.*/\1/p' "$4" ;;
        "-extract ProgramArguments.1") echo "$state/bin/custom-auto-update.sh" ;;
        "-replace StartInterval") sed "s/>300</>$4</" "$7" >"$6" ;;
        "-lint "*) test -s "$2" ;;
        *) return 1 ;;
      esac
    }
  fi
  for interval in 300 90; do
    cat >"$plist" <<PLIST
<plist version="1.0"><dict>
<key>ProgramArguments</key><array><string>/bin/bash</string><string>$state/bin/custom-auto-update.sh</string></array>
<key>StartInterval</key><integer>$interval</integer>
</dict></plist>
PLIST
    migrate_interval || exit 1
    expected=25
    [[ "$interval" == 300 ]] || expected="$interval"
    [[ "$(plutil -extract StartInterval raw "$plist")" == "$expected" ]] || exit 1
  done
  echo "ok  migrate only the former default interval"
) || failed=1
exit "$failed"
