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
echo 'touch "$2/Contents/.signed"' >scripts/custom-build-install.sh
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
build_local() { echo local >>"$root/calls"; return 1; }
# "$root/runs" has a line "id commit status" for each run, newest first. A completed run has the app.
gh() {
  case "$1 $2" in
    "api "*head_sha=*)
      local sha="${2#*head_sha=}"
      # After some polls of commit one, GitHub finishes commit two.
      echo x >>"$root/polls"
      [[ -f "$root/finish" ]] && (($(wc -l <"$root/polls") > 4)) && sed -i.bak "s/^2 \(.*\) queued/2 \1 completed/" "$root/runs"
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
  POKEBOTS_CLOUD_QUEUE=2 bash "$root/driver.sh"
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
case_ "a finished older build is offered while the newest waits" "$docs" "take 3 local" <<<"4 $three queued
3 $docs completed
2 $two completed
1 $one completed"
# GitHub builds no app for a commit of only docs: the app change under it is the one to take.
git -C "$root/remote" reset -q --hard "$docs"
case_ "a docs commit on top: the app change under it is taken" "$two" "take 2" <<<"2 $two completed
1 $one completed"
old="$two" case_ "a docs commit on top of the installed app: nothing to build" "" "" <<<"2 $two completed"
git -C "$root/remote" reset -q --hard "$one" && git -C "$root/source" update-ref refs/remotes/origin/main "$one"
# Main moves to commit two while the job waits for commit one.
sed -i.bak 's|^fetch_main() .*|fetch_main() { [[ -s "$root/polls" ]] \&\& git -C "$root/remote" reset -q --hard "$two"; git -C "$source_repo" fetch -q "$root/remote" "+refs/heads/main:refs/remotes/origin/main"; }|' "$root/driver.sh"
touch "$root/finish"
export two
case_ "a newer build that finishes during the wait is taken" "$two" "take 2" <<<"2 $two queued
1 $one queued"
exit "$failed"
