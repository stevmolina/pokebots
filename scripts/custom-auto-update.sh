#!/usr/bin/env bash
# Keeps "/Applications/Pokebots.app" on the newest commit of `origin/main`.
#
# A launchd job runs this script every 5 minutes (`scripts/custom-auto-update-setup.sh` installs the
# job). The job does not belong to an agent session, so it cannot stop when a session ends.
#
# One run:
#   1. Fetch `origin/main`. Stop when the installed commit is already the newest, or when the new
#      commits change only files that are not in the app (docs, mobile, account service, CI).
#   2. When the commit changes no native part, make the new app here: the signed manifest of the commit
#      names its `out/**` and `resources/**` files, and `scripts/custom-app-delta.mjs` puts them in a copy
#      of the installed app (or of the GitHub build with the same native parts), which downloads only
#      the changed files. When the running app gets the change as a live UI update, offer nothing.
#      Else take the newest app change's app from GitHub (`.github/workflows/pokebots-mac-build.yml`) and sign it
#      here. This Mac builds the app itself only when GitHub has no build of the commit, no free machine
#      for 45 minutes, or no download.
#      When `main` moved during the build, build the newest commit again (3 builds at most).
#   3. Copy the build to `offer/` and stage it for approval. The app checks for work before the copy and
#      before it quits. An offer stays installable while a newer commit builds: an approval during the
#      build installs it at once, and the finished build takes its place.
#   4. After the app exits, back it up, install the approved build, and open it. The app writes
#      `started` when it is up. Restore the backup if the new app does not stay up.
#   5. Record the result in `status.json` and the log.
#
# Every start touches `last-check`, also when another run holds the lock. The app reads it, with the
# launchd state, to show that updates are off. A run that finds "building" or
# "installing" from a run that is gone (stopped by a reload, a crash or a restart) says so and
# starts again.
#
# State, the build worktree and the log are in ~/.local/state/pokebots-autoupdate/.
# A build that fails on the network (no DNS, a dropped download) is tried again on its own, with a
# longer wait each time (5, 10, 20, 40, 60, 60 minutes), also for the same commit. Another failure
# waits until `main` moves. The app's Retry writes `retry-requested`, which builds the failed commit
# again at once. A build is offered only when its app bundle is complete and signed (`built-commit`
# names it); an offer without one is dropped and built again, so a Restart never installs nothing.
# The signature is verified when a build is offered and again on the copy that goes in place.
# Each run first takes the newest copy of this script from `origin/main`, so a fix reaches a job
# that is stuck. `--force` rebuilds the latest commit. `--apply` installs an already staged commit
# when bootstrapping the sidebar button.
set -euo pipefail

main() {
  force=0
  [[ "${1:-}" == "--force" ]] && force=1
  local apply=0
  [[ "${1:-}" == "--apply" ]] && apply=1

  state="${POKEBOTS_AUTOUPDATE_STATE:-$HOME/.local/state/pokebots-autoupdate}"
  # OPENBOT_CUSTOM_REPO is the name that jobs installed before the rename to Pokebots set.
  source_repo="${POKEBOTS_REPO:-${OPENBOT_CUSTOM_REPO:?Set POKEBOTS_REPO to the pokebots checkout.}}"
  worktree="$state/repo"
  log="$state/update.log"
  target="/Applications/Pokebots.app"
  legacy_target="/Applications/OpenBot Custom.app"
  mkdir -p "$state"
  touch "$state/last-check"
  # Keep the log small: the last 2000 lines.
  if [[ -f "$log" ]] && (($(wc -l <"$log") > 4000)); then
    tail -n 2000 "$log" >"$log.tmp" && mv "$log.tmp" "$log"
  fi
  exec >>"$log" 2>&1

  setup_path
  take_lock || exit 0
  say "Run started (pid $$)."
  recover_stale_status
  touch "$state/manual-updates"

  # The app's Retry: build a failed commit again now, without waiting for the backoff.
  local retry_now=0
  if [[ -f "$state/retry-requested" ]]; then
    retry_now=1
    # Consume this request only after a successful fetch.
    say "Retry requested from the app."
  fi

  local staged approved
  staged="$(cat "$state/staged-commit" 2>/dev/null || true)"
  approved="$(cat "$state/approved-commit" 2>/dev/null || true)"
  # An offer must point at a complete build of that commit. An offer that a failed build, a cleaned
  # worktree or a hand edit left behind is dropped here and built again below.
  if [[ -n "$staged" ]] && ! staged_build_ok "$staged"; then
    say "The offered build $(short "$staged" 2>/dev/null || echo "$staged") is not complete. Building it again."
    rm -f "$state/staged-commit" "$state/approved-commit" "$state/built-commit"
    if [[ "$(cat "$state/failed-commit" 2>/dev/null || true)" == "$staged" ]]; then clear_failure; fi
    staged=""
    approved=""
    write_status interrupted "" "The offered build was not complete. Building it again."
  fi
  if [[ -n "$staged" ]] && [[ "$apply" == 1 || "$approved" == "$staged" ]]; then
    if [[ "$apply" == 1 ]]; then
      # An approval by hand. The app's automatic one keeps `approved-automatically` and waits for all work.
      rm -f "$state/approved-automatically"
      printf '%s\n' "$staged" >"$state/approved-commit"
    fi
    apply_offer "$staged"
    return
  fi

  if [[ "$apply" == 1 ]]; then
    say "No build is ready to install."
    return 1
  fi

  # Offline (no DNS, no route): try again at the next check. The installed app and any offer stay.
  if ! fetch_main; then
    say "Could not reach GitHub. The next check tries again."
    return 0
  fi
  refresh_own_copy_from_main
  if [[ "$retry_now" == 1 ]]; then rm -f "$state/retry-requested" "$state/retry"; fi

  # Keep the offered build while it is still the newest app change. An offer that main has passed is
  # replaced when the newer build is ready, so Restart always has a build to install.
  if [[ "$force" == 0 && -n "$staged" ]]; then
    if ! app_changed "$staged" "$(git -C "$source_repo" rev-parse origin/main)"; then return 0; fi
    say "Main moved past the offered build $(short "$staged"). It stays ready while the newest commit builds."
  fi

  local newest installed failed
  newest="$(newest_app_commit "$(git -C "$source_repo" rev-parse origin/main)")"
  installed="$(cat "$state/installed-commit" 2>/dev/null || true)"
  failed="$(cat "$state/failed-commit" 2>/dev/null || true)"

  if [[ "$force" == 0 ]]; then
    if live_delivered "$newest"; then
      say "Up to date at $(short "$newest"): the running app has it as a UI update."
      clear_failure
      return 0
    fi
    if [[ "$newest" == "$installed" ]]; then
      say "Up to date at $(short "$newest")."
      clear_failure
      [[ "$(status_field status)" == installed ]] || write_status installed "$newest" "Installed $(describe "$newest")."
      return 0
    fi
    if [[ "$newest" == "$failed" && "$retry_now" == 0 ]]; then
      if ! retry_due "$newest"; then
        say "$(short "$newest") failed before. $(retry_note "$newest")"
        return 0
      fi
      say "Building $(short "$newest") again after a network failure (attempt $(retry_attempts "$newest") of ${#RETRY_DELAYS[@]})."
    fi
    if [[ -n "$installed" ]] && ! app_changed "$installed" "$newest"; then
      say "$(short "$installed")..$(short "$newest") changes no app file. Recording it as installed."
      echo "$newest" >"$state/installed-commit"
      clear_failure
      write_status installed "$newest" "Installed $(describe "$newest")."
      return 0
    fi
  fi

  if [[ -z "$staged" ]]; then rm -f "$state/staged-commit" "$state/approved-commit" "$state/built-commit"; fi
  local built="" ready
  rm -f "$state/ready-commit"
  # A finished build comes first. The loop then builds the newest commit while that one is offered.
  ready="$(cloud_newest_ready "${staged:-$installed}" || true)"
  # A commit that needs no Mac build has no app on GitHub, so an older finished build would win here.
  [[ -z "$ready" || "$force" == 1 ]] || delta_usable "$newest" || newest="$ready"
  for _ in 1 2 3 4 5 6; do
    write_status building "$newest" "Building $(describe "$newest")."
    local code=0
    build_and_serve_offer "$newest" || code=$?
    if ((code == 3)); then
      record_live "$newest"
    elif ((code != 0)); then
      if [[ -f "$state/ready-commit" ]]; then
        newest="$(cat "$state/ready-commit")"
        rm -f "$state/ready-commit"
        say "GitHub finished $(short "$newest") first. Taking it."
        continue
      fi
      record_build_failure "$newest"
      return 1
    fi
    if ((code != 3)) && { ! built_app_ok || ! publish_offer "$newest"; }; then
      say "The build of $(short "$newest") made no complete, signed app, or it could not be copied to the offer."
      echo "bundle check failed" >>"$state/last-build.log"
      record_build_failure "$newest"
      return 1
    fi
    built="$newest"
    fetch_main || break
    newest="$(newest_app_commit "$(git -C "$source_repo" rev-parse origin/main)")"
    [[ "$newest" == "$built" ]] && break
    app_changed "$built" "$newest" || break
    say "main moved to $(short "$newest") during the build. Building the newest commit."
  done

  refresh_own_copy
  # An approval that waited for work, or that came at the end of the build, holds for the new build.
  if offer_approved; then apply_offer "$(cat "$state/staged-commit")"; fi
}

# The running app loads this commit itself (`src/main/renderer-bundles.ts`), so there is nothing to
# install. An older offer that nobody approved goes: it must not put older files in place.
record_live() {
  local commit="$1"
  printf '%s\n' "$commit" >"$state/live-commit"
  if ! offer_approved; then
    rm -f "$state/staged-commit" "$state/built-commit"
    rm -rf "$state/offer"
  fi
  clear_failure
  say "$(describe "$commit") changes only the UI. The running app loads it without an install."
  write_status installed "$commit" "$(describe "$commit") is live as a UI update."
}

# True while the app that took commit $1 as a UI update still takes UI updates, and did not refuse it.
# It writes `live-ui-updates`: its pid and commit, then each commit that did not start.
live_delivered() {
  [[ "$(cat "$state/live-commit" 2>/dev/null || true)" == "$1" && -f "$state/live-ui-updates" ]] || return 1
  ! tail -n +2 "$state/live-ui-updates" | grep -qx "$1"
}

# Installs an approved offer when the app has no work.
apply_offer() {
  if ask_app probe "$1"; then
    install_app "$1"
  else
    defer_install "$1" "$?"
  fi
}

offer_approved() {
  local staged
  staged="$(cat "$state/staged-commit" 2>/dev/null || true)"
  [[ -n "$staged" && "$(cat "$state/approved-commit" 2>/dev/null || true)" == "$staged" ]]
}

# Builds commit $1. The build takes minutes and holds the lock, so this run also installs the offer
# when the user approves it meanwhile. A busy app is asked again; a silent one is not.
build_and_serve_offer() {
  local commit="$1" pid next=0 offer
  (build "$commit" 2>&1 | tee "$state/last-build.log") &
  pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    if ((next >= 0 && SECONDS >= next)) && offer_approved; then
      offer="$(cat "$state/staged-commit")"
      say "Installing the offered build $(short "$offer") while $(short "$commit") builds."
      apply_offer "$offer" || true
      case "$(status_field status)" in
        waiting) next=$((SECONDS + 5)) ;;
        installed) write_status building "$commit" "Building $(describe "$commit")." ;;
        *) next=-1 ;;
      esac
    fi
    sleep 1
  done
  wait "$pid"
}

# Makes the finished build the offer. It is a copy, because the next build empties `dist-custom`. An
# approval of the offer before it moves to this one: the user asked for the update.
publish_offer() {
  local commit="$1" source previous
  source="$(built_app)"
  rm -rf "$state/offer.new"
  mkdir -p "$state/offer.new"
  # -c clones the files on APFS, which takes no time and no space.
  cp -cRp "$source" "$state/offer.new/Pokebots.app" 2>/dev/null || {
    rm -rf "$state/offer.new/Pokebots.app"
    cp -Rp "$source" "$state/offer.new/Pokebots.app"
  } || return 1
  bundle_signed "$state/offer.new/Pokebots.app" || return 1
  previous="$(cat "$state/staged-commit" 2>/dev/null || true)"
  # The app approves only what `staged-commit` names. The approval file stays: the app can write it at
  # any moment of the swap, and a delete would lose that click.
  rm -f "$state/staged-commit"
  [[ -n "$previous" ]] || rm -f "$state/approved-commit"
  rm -rf "$state/offer"
  mv "$state/offer.new" "$state/offer"
  clear_failure
  printf '%s\n' "$commit" >"$state/built-commit"
  write_status ready "$commit" "Ready to install $(describe "$commit")."
  carry_approval "$previous" "$commit"
  printf '%s\n' "$commit" >"$state/staged-commit.new"
  mv "$state/staged-commit.new" "$state/staged-commit"
  # Again, for an approval that arrived between the first look and the new offer.
  carry_approval "$previous" "$commit"
}

carry_approval() {
  local previous="$1" commit="$2"
  [[ -n "$previous" && "$(cat "$state/approved-commit" 2>/dev/null || true)" == "$previous" ]] || return 0
  printf '%s\n' "$commit" >"$state/approved-commit.job"
  mv "$state/approved-commit.job" "$state/approved-commit"
}

# Waits, in seconds, before each automatic build of a commit that failed on the network. After the
# last one the commit waits for a new commit on main, or for Retry in the app.
RETRY_DELAYS=(300 600 1200 2400 3600 3600)

# A failure that the next try can pass: DNS, a dropped connection, a timeout, a busy server.
transient_failure() {
  grep -qE 'ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|socket hang up|getaddrinfo|Could not resolve host|Failed to connect to|Connection timed out|Operation timed out|unable to access .https|SSL_ERROR_SYSCALL|TLS handshake|HTTP 50[234]|status code 50[234]|50[234] (Bad Gateway|Service Unavailable|Gateway Time-?out)|fetch failed|network timeout|Timeout awaiting .request|ERR_SOCKET' \
    "$state/last-build.log" 2>/dev/null
}

retry_field() {
  local commit="$1" field="$2" line
  line="$(cat "$state/retry" 2>/dev/null || true)"
  [[ "${line%% *}" == "$commit" ]] || { echo ""; return; }
  echo "$line" | awk -v f="$field" '{ print $f }'
}
retry_attempts() { local n; n="$(retry_field "$1" 2)"; echo "${n:-0}"; }

# True when the commit failed on the network and its wait is over.
retry_due() {
  local next
  next="$(retry_field "$1" 3)"
  [[ -n "$next" ]] && (($(date +%s) >= next))
}

retry_note() {
  local next
  next="$(retry_field "$1" 3)"
  if [[ -n "$next" ]]; then
    echo "Trying again after $(date -r "$next" '+%H:%M' 2>/dev/null || date -d "@$next" '+%H:%M')."
  else
    echo "Waiting for a new commit or Retry in the app."
  fi
}

# Records a failed build: a network failure is tried again later, up to the last wait.
record_build_failure() {
  local commit="$1" attempts delay next
  echo "$commit" >"$state/failed-commit"
  attempts="$(retry_attempts "$commit")"
  if transient_failure && ((attempts < ${#RETRY_DELAYS[@]})); then
    delay="${RETRY_DELAYS[$attempts]}"
    next=$(($(date +%s) + delay))
    echo "$commit $((attempts + 1)) $next" >"$state/retry"
    write_status build_failed "$commit" "The build of $(describe "$commit") could not reach the network. Pokebots tries again in $((delay / 60)) minutes."
    notify "Build of $(describe "$commit") failed on the network. Trying again in $((delay / 60)) minutes."
    return 0
  fi
  rm -f "$state/retry"
  write_status build_failed "$commit" "The build of $(describe "$commit") failed. See $log."
  notify "Build failed for $(describe "$commit"). The installed app did not change."
}

clear_failure() { rm -f "$state/failed-commit" "$state/retry"; }

# The value as written, so with its JSON escapes.
status_field() {
  sed -nE "s/.*\"$1\":\"(([^\"\\\\]|\\\\.)*)\".*/\1/p" "$state/status.json" 2>/dev/null || true
}

# A complete macOS app: an Info.plist and an executable. Cheap, so each run can check it.
bundle_ok() {
  local app="$1"
  [[ -n "$app" && -f "$app/Contents/Info.plist" ]] || return 1
  [[ -f "$app/Contents/MacOS/Pokebots" && -x "$app/Contents/MacOS/Pokebots" ]] || return 1
}

# A complete app with a valid signature where codesign exists. It reads the whole bundle.
bundle_signed() {
  bundle_ok "$1" || return 1
  if command -v codesign >/dev/null 2>&1; then
    codesign --verify --strict "$1" >/dev/null 2>&1 || return 1
  fi
}

built_app() { find "$worktree/dist-custom" -maxdepth 2 -name '*.app' -type d 2>/dev/null | head -n 1; }
offer_app() { echo "$state/offer/Pokebots.app"; }
built_app_ok() { bundle_ok "$(built_app)"; }

# The offer is installable: the last good build made it, and its bundle in `offer/` is complete. A
# commit that failed is never offered. A job from before `offer/` left its bundle in the worktree.
staged_build_ok() {
  local commit="$1"
  [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || return 1
  [[ "$(cat "$state/built-commit" 2>/dev/null || true)" == "$commit" ]] || return 1
  [[ "$(cat "$state/failed-commit" 2>/dev/null || true)" != "$commit" ]] || return 1
  if [[ ! -d "$state/offer" && "$(git -C "$worktree" rev-parse HEAD 2>/dev/null || true)" == "$commit" ]] &&
    built_app_ok; then
    publish_offer "$commit" || return 1
  fi
  bundle_ok "$(offer_app)"
}

setup_path() {
  local brew prefix
  for brew in /opt/homebrew/bin/brew /usr/local/bin/brew; do
    if [[ -x "$brew" ]]; then
      prefix="$("$brew" --prefix)"
      export PATH="$prefix/opt/node@24/bin:$prefix/bin:$PATH"
      break
    fi
  done
  export PATH="$HOME/.local/bin:$PATH:/usr/bin:/bin:/usr/sbin:/sbin"
}

say() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }
short() { git -C "$source_repo" rev-parse --short "$1"; }

# "PR #70: Make the dock rows taller" for a merge commit, else the commit subject.
describe() {
  local subject body
  subject="$(git -C "$source_repo" log -1 --format=%s "$1")"
  body="$(git -C "$source_repo" log -1 --format=%b "$1" | sed -n '/./{p;q;}')"
  if [[ "$subject" =~ ^Merge\ pull\ request\ (#[0-9]+) && -n "$body" ]]; then
    echo "PR ${BASH_REMATCH[1]}: $body"
  else
    echo "$(short "$1") $subject"
  fi
}

# A directory lock. A lock whose process is gone is taken over.
take_lock() {
  local lock="$state/lock"
  if mkdir "$lock" 2>/dev/null; then
    echo $$ >"$lock/pid"
  else
    local owner
    owner="$(cat "$lock/pid" 2>/dev/null || true)"
    if [[ -n "$owner" ]] && kill -0 "$owner" 2>/dev/null; then
      return 1
    fi
    rm -f "$lock/install-request" "$lock/idle" "$lock/busy"
    echo $$ >"$lock/pid"
  fi
  staging_dir=""
  trap '[[ -n "${staging_dir:-}" ]] && rm -rf "$staging_dir"; rm -rf "$state/lock"' EXIT
}

# This run holds the lock, so a busy status was written by a run that is gone. Without this, the
# status stays "building" until the next build ends, and nothing shows that the run died.
recover_stale_status() {
  local previous commit
  previous="$(sed -n 's/.*"status":"\([a-z_]*\)".*/\1/p' "$state/status.json" 2>/dev/null || true)"
  case "$previous" in
    building | installing) ;;
    *) return 0 ;;
  esac
  commit="$(sed -n 's/.*"commit":"\([0-9a-f]*\)".*/\1/p' "$state/status.json" 2>/dev/null || true)"
  if [[ -n "$commit" && "$commit" == "$(cat "$state/installed-commit" 2>/dev/null || true)" ]]; then
    say "The last run stopped while $previous, after it installed $commit."
    write_status installed "$commit" "Installed $commit."
    return 0
  fi
  say "The last run stopped while $previous. Starting again."
  write_status interrupted "$commit" "The last run stopped while $previous. The next check starts again."
}

# HTTPS with the GitHub CLI token, so the job does not need an SSH agent.
fetch_main() {
  git -C "$source_repo" -c credential.helper= -c 'credential.helper=!gh auth git-credential' \
    fetch -q https://github.com/stevmolina/pokebots.git '+refs/heads/main:refs/remotes/origin/main'
}

# The newest commit at or before $1 on main that changes the app. GitHub builds no app for a commit of
# only docs, mobile or a service, and this Mac would then build it. The walk stops at the installed
# commit, and after 200 commits.
newest_app_commit() {
  local commit="$1" installed parent i
  installed="$(cat "$state/installed-commit" 2>/dev/null || true)"
  for ((i = 0; i < 200; i++)); do
    [[ "$commit" != "$installed" ]] || break
    parent="$(git -C "$source_repo" rev-parse -q --verify "$commit^1")" || break
    app_changed "$parent" "$commit" && break
    commit="$parent"
  done
  echo "$commit"
}

# True when a file in the range can change the desktop app.
app_changed() {
  local count
  count="$(git -C "$source_repo" diff --name-only "$1" "$2" |
    grep -cvE '^(docs/|changelog\.d/|apps/mobile/|apps/auth-api/|apps/site-router/|remote/|\.github/|[^/]*\.md$)' || true)"
  ((count > 0))
}

build() {
  local commit="$1"
  if [[ ! -d "$worktree/.git" && ! -f "$worktree/.git" ]]; then
    git -C "$source_repo" worktree add -q --detach "$worktree" "$commit" || return 1
  fi
  git -C "$worktree" checkout -q --detach -f "$commit" || return 1
  git -C "$worktree" clean -fdq || return 1
  say "Building $(describe "$commit")."
  [[ "$(git -C "$worktree" rev-parse HEAD)" == "$commit" ]] || return 1
  local cloud=0
  build_cloud "$commit" || cloud=$?
  # 3: the running app takes this commit as a UI update.
  [[ "$cloud" == 2 ]] || return "$cloud"
  build_local
}

build_local() {
  echo "Building on this Mac."
  (cd "$worktree" && GH_TOKEN="$(gh auth token)" bash scripts/custom-build-install.sh --no-install)
}

# The newest run of the Mac build for commit $1: "id status conclusion", or nothing. Only a push to main
# counts, so a pull request can never supply the app.
cloud_run() {
  gh api "repos/stevmolina/pokebots/actions/workflows/pokebots-mac-build.yml/runs?head_sha=$1&branch=main&event=push&per_page=1" \
    --jq '.workflow_runs[] | "\(.id) \(.status) \(.conclusion // "none")"'
}

# True when run $1 saved the app. The run itself can still wait for the machine that is not needed.
cloud_app_ready() {
  [[ "$(gh api "repos/stevmolina/pokebots/actions/runs/$1/artifacts?name=pokebots-everyday-mac" \
    --jq '[.artifacts[] | select(.expired | not)] | length')" == 1 ]]
}

# The newest commit of main after commit $1 that changes the app and has a finished build on GitHub.
# Merges come faster than builds when GitHub is short of machines, so this is often not the newest one.
cloud_newest_ready() {
  local base="$1" runs id sha
  [[ -n "$base" ]] || return 0
  runs="$(gh api "repos/stevmolina/pokebots/actions/workflows/pokebots-mac-build.yml/runs?branch=main&event=push&per_page=15" \
    --jq '.workflow_runs[] | select(.status == "in_progress" or .status == "completed") | "\(.id) \(.head_sha)"')" || return 1
  while read -r id sha; do
    [[ -n "$sha" ]] || continue
    [[ "$sha" != "$base" ]] || return 0
    # A commit that main got after the last fetch.
    if ! git -C "$source_repo" merge-base --is-ancestor "$sha" origin/main 2>/dev/null; then
      fetch_main || return 1
      git -C "$source_repo" merge-base --is-ancestor "$sha" origin/main 2>/dev/null || continue
    fi
    git -C "$source_repo" merge-base --is-ancestor "$base" "$sha" 2>/dev/null || continue
    app_changed "$base" "$sha" || continue
    if cloud_app_ready "$id"; then
      echo "$sha"
      return 0
    fi
  done <<<"$runs"
}

# True when a machine ran the build of run $1 and a step failed. GitHub also reports "failure" for a run
# that got no machine; such a job has no steps.
cloud_build_broke() {
  [[ "$(gh api "repos/stevmolina/pokebots/actions/runs/$1/jobs" \
    --jq '[.jobs[] | select(.conclusion == "failure" and (.steps | length) > 0)] | length')" != 0 ]]
}

# Waits for GitHub's build of commit $1, then downloads and signs it. Returns 0 when the app is in
# `dist-custom`, 1 when the build failed, and 2 when this Mac must build. A run that got no
# machine starts again until the 45 minutes end. A broken build starts again once for each call, so
# Retry in the app also starts it again. When GitHub finishes a newer commit first, it writes that commit
# to `ready-commit` and returns 1.
build_cloud() {
  local commit="$1" poll="${POKEBOTS_CLOUD_POLL:-20}" run id status conclusion
  local started=$SECONDS answered=$SECONDS waited=0 rerun=0 polls=0 ready delta=4
  while true; do
    # The small update first. 4: the manifest is not published yet, so ask again at the next turn.
    if [[ "$delta" == 4 ]]; then
      delta=0
      build_delta "$commit" || delta=$?
      [[ "$delta" != 0 ]] || return 0
      [[ "$delta" != 3 ]] || return 3
    fi
    if run="$(cloud_run "$commit")"; then
      answered=$SECONDS
    elif ((SECONDS - answered >= ${POKEBOTS_CLOUD_OFFLINE:-600})); then
      echo "Failed to connect to GitHub."
      return 1
    else
      sleep "$poll"
      continue
    fi
    waited=$((SECONDS - started))
    if [[ -z "$run" ]]; then
      if ((waited >= ${POKEBOTS_CLOUD_MISSING:-180})); then
        echo "GitHub has no build of this commit."
        return 2
      fi
      sleep "$poll"
      continue
    fi
    read -r id status conclusion <<<"$run"
    if cloud_app_ready "$id"; then break; fi
    if ((++polls % 3 == 0)); then
      ready="$(cloud_newest_ready "$commit" 2>/dev/null || true)"
      if [[ -n "$ready" ]]; then
        echo "$ready" >"$state/ready-commit"
        return 1
      fi
    fi
    if [[ "$status" != in_progress ]] && ((waited >= ${POKEBOTS_CLOUD_QUEUE:-2700})); then
      echo "GitHub had no free Mac."
      return 2
    fi
    if [[ "$status" == completed ]]; then
      if [[ "$conclusion" == success ]]; then
        echo "GitHub no longer has the app of this build."
        return 2
      fi
      if [[ "$conclusion" != cancelled ]] && cloud_build_broke "$id"; then
        if [[ "$rerun" == 1 ]]; then
          echo "The build on GitHub failed: https://github.com/stevmolina/pokebots/actions/runs/$id"
          return 1
        fi
        rerun=1
      fi
      if gh run rerun "$id" --repo stevmolina/pokebots; then
        echo "The build on GitHub ended with \"$conclusion\". Started it again."
      fi
    fi
    sleep "$poll"
  done

  local download="$state/download"
  rm -rf "$download" "$worktree/dist-custom"
  mkdir -p "$download" "$worktree/dist-custom/mac-arm64"
  if gh run download "$id" --repo stevmolina/pokebots --name pokebots-everyday-mac --dir "$download" &&
    tar -xzf "$download/Pokebots.app.tar.gz" -C "$worktree/dist-custom/mac-arm64"; then
    rm -rf "$download"
    echo "Downloaded the app that GitHub built."
    (cd "$worktree" && bash scripts/custom-build-install.sh --sign "$worktree/dist-custom/mac-arm64/Pokebots.app")
    return
  fi
  rm -rf "$download" "$worktree/dist-custom"
  echo "Could not download the app from GitHub."
  return 2
}

# The helper of the small update. Arguments: a command, the commit and its own options.
delta_helper() {
  local command="$1" commit="$2"
  shift 2
  node "$state/bin/custom-app-delta.mjs" "$command" --commit "$commit" --keys "$state/bin/update-signing-keys.ts" "$@"
}

# Where the small update of commit $1 comes from, as `custom-app-delta.mjs plan` prints it. Returns 4
# when the manifest is not published yet, and 1 when there is no small update.
delta_plan() {
  local commit="$1" live=()
  [[ -f "$state/bin/custom-app-delta.mjs" && -f "$state/bin/update-signing-keys.ts" ]] || return 1
  command -v node >/dev/null 2>&1 || return 1
  # `--force` installs, also a change that the app already shows.
  [[ "${force:-0}" == 1 ]] || live=(--live "$state/live-ui-updates" --pids "$(app_pids | tr '\n' ' ')")
  mkdir -p "$state/delta"
  delta_helper plan "$commit" --installed "$target" --manifest "$state/delta/manifest.json" \
    ${live[@]+"${live[@]}"} 2>"$state/delta/error"
}

delta_usable() {
  local plan
  plan="$(delta_plan "$1")" || return 1
  [[ "$plan" != "base shell "* ]]
}

# The app of a push to main with the native parts $1, from GitHub, into `delta/shell`. A pull request
# or a fork can upload an artifact with this name, so only a run of main of this repository counts.
delta_shell() {
  local name="pokebots-mac-shell-$1" run
  run="$(gh api "repos/stevmolina/pokebots/actions/artifacts?name=$name&per_page=30" \
    --jq '[.artifacts[] | select((.expired | not) and .workflow_run.head_branch == "main" and .workflow_run.head_repository_id == .workflow_run.repository_id)][0].workflow_run.id // empty')" || return 1
  [[ -n "$run" ]] || return 1
  mkdir -p "$state/delta/shell"
  gh run download "$run" --repo stevmolina/pokebots --name "$name" --dir "$state/delta/shell" &&
    tar -xzf "$state/delta/shell/Pokebots.app.tar.gz" -C "$state/delta/shell"
}

# Makes the app of commit $1 in `dist-custom` from an app with the same native parts, and signs it.
# Returns 0 when it is there, 3 when the running app needs no install, 4 when the manifest is not
# published yet, and 1 to take the full app.
build_delta() {
  local commit="$1" plan base code=0 counts out="$worktree/dist-custom/mac-arm64/Pokebots.app"
  rm -rf "$state/delta"
  plan="$(delta_plan "$commit")" || code=$?
  [[ "$code" != 4 ]] || return 4
  if [[ "$code" != 0 ]]; then
    delta_fallback "$(tail -n 1 "$state/delta/error" 2>/dev/null)"
    return 1
  fi
  case "$plan" in
    ui-live)
      rm -rf "$state/delta"
      return 3
      ;;
    "base installed") base="$target" ;;
    "base shell "*)
      base="$state/delta/shell/Pokebots.app"
      delta_shell "${plan##* }" || {
        delta_fallback "GitHub has no app with these native parts."
        return 1
      }
      ;;
    *)
      delta_fallback "The helper gave no plan."
      return 1
      ;;
  esac
  rm -rf "$worktree/dist-custom"
  if counts="$(delta_helper apply "$commit" --manifest "$state/delta/manifest.json" --base "$base" \
    --out "$out" 2>"$state/delta/error")" &&
    (cd "$worktree" && bash scripts/custom-build-install.sh --sign "$out"); then
    echo "Made the app from $(basename "$base") on this Mac: $counts"
    rm -rf "$state/delta"
    return 0
  fi
  rm -rf "$worktree/dist-custom"
  delta_fallback "$(tail -n 1 "$state/delta/error" 2>/dev/null)"
  return 1
}

delta_fallback() {
  local reason="${1:-it failed}"
  echo "No small update: ${reason%.}. Taking the full app."
  rm -rf "$state/delta"
}

# Use the executable path. The command line that pgrep -f sees can differ from it.
app_pids() {
  ps -axo pid=,comm= | awk -v app="$target/Contents/MacOS/" -v legacy="$legacy_target/Contents/MacOS/" '
    { pid = $1; sub(/^ *[0-9]+ +/, "") }
    index($0, app) == 1 || index($0, legacy) == 1 { print pid }'
}

# The app reads the lock every second. It checks live work again before it quits,
# even if the first probe passed. An older app cannot answer, so wait for a normal exit.
# Return 1 only for a busy reply to this request and 2 for an unconfirmed state.
ask_app() {
  local action="$1" commit="$2" pid token limit=12 current i
  pid="$(app_pids)" || return 2
  [[ -n "$pid" ]] || return 0
  [[ "$pid" =~ ^[0-9]+$ ]] || return 2
  token="$$ $pid $commit"
  [[ "$action" == quit ]] && limit=60
  # Both checks share a token. Never use the first reply for the second check.
  rm -f "$state/lock/busy" "$state/lock/idle" || return 2
  printf '%s %s\n' "$action" "$token" >"$state/lock/install-request" || return 2
  # `limit` is in seconds. A short step, so that a reply or an exit is seen at once.
  for ((i=0; i<limit*5; i++)); do
    sleep 0.2
    current="$(app_pids)" || return 2
    [[ -n "$current" ]] || return 0
    [[ "$current" == "$pid" ]] || return 2
    if [[ "$(cat "$state/lock/busy" 2>/dev/null || true)" == "$token" ]]; then
      return 1
    fi
    if [[ "$action" == probe && "$(cat "$state/lock/idle" 2>/dev/null || true)" == "$token" ]]; then
      rm -f "$state/lock/install-request" || return 2
      return 0
    fi
  done
  return 2
}

defer_install() {
  local commit="$1" reply="$2" installed source reason
  rm -f "$state/lock/install-request"
  if [[ "$reply" == 1 ]]; then
    say "The app has work in progress. Keeping the approved build."
    write_status waiting "$commit" "Waiting for work to finish."
    return 0
  fi

  # The recorded commit is a diagnostic hint only. It never authorizes a restart.
  reason="The app did not confirm that it can restart."
  installed="$(cat "$state/installed-commit" 2>/dev/null || true)"
  if [[ "$installed" =~ ^[0-9a-f]{40}$ ]] &&
     source="$(git -C "$worktree" show "$installed:src/main/pokebots-update-job.ts" 2>/dev/null)" &&
     [[ "$source" != *install-request* ]]; then
    reason="The installed app predates restart checks."
  fi
  say "$reason Keeping the approved build for the next check."
  write_status restart_required "$commit" "$reason After work finishes, quit normally. The next check installs the approved build."
}

# Copy a bundle to a non-.app staging path and verify it before moving it into place, so macOS
# cannot launch or lock a half-copied app under App Management TCC.
stage_bundle() {
  local src="$1" dst="$2"
  rm -rf "$dst"
  # -c clones the files on APFS, which takes no time and no space. A failed copy leaves no part behind.
  cp -cRp "$src" "$dst" 2>/dev/null || {
    rm -rf "$dst"
    ditto "$src" "$dst"
  } || return 1
  [[ -f "$dst/Contents/Info.plist" ]] || return 1
  # The last check of the copy that runs.
  codesign --verify --strict "$dst" >/dev/null 2>&1
}

restore_previous_app() {
  local previous="$1" backup="$2" restore_target="$3" target_dir="$4"
  if [[ -n "$previous" && -d "$previous" ]]; then
    if ! mv "$previous" "$restore_target"; then
      ditto "$previous" "$restore_target" || return 1
      rm -rf "$previous"
    fi
    open -a "$restore_target" >/dev/null 2>&1 || true
    return 0
  fi
  if [[ -n "$backup" && -d "$backup" ]]; then
    local restore_stage="$target_dir/.Pokebots.restore.$$"
    staging_dir="$restore_stage"
    if stage_bundle "$backup" "$restore_stage" && mv "$restore_stage" "$restore_target"; then
      staging_dir=""
      open -a "$restore_target" >/dev/null 2>&1 || true
      return 0
    fi
    rm -rf "$restore_stage"
    staging_dir=""
    return 1
  fi
}

install_app() {
  local commit="$1" built target_dir staging previous backup legacy_backup restore_target
  built="$(offer_app)"
  if ! bundle_ok "$built"; then
    rm -f "$state/built-commit" "$state/approved-commit" "$state/staged-commit"
    say "No complete app in $state/offer. The installed app did not change."
    write_status install_failed "$commit" "The build of $(describe "$commit") was not complete. The installed app did not change. The next check builds it again."
    return 1
  fi

  target_dir="$(dirname "$target")"
  staging="$target_dir/.Pokebots.staging.$$"
  staging_dir="$staging"
  if ! stage_bundle "$built" "$staging"; then
    rm -rf "$staging"
    staging_dir=""
    rm -f "$state/built-commit" "$state/approved-commit" "$state/staged-commit"
    say "Failed to stage $(describe "$commit"). The installed app did not change."
    write_status install_failed "$commit" "Failed to stage $(describe "$commit"). The installed app did not change."
    notify "Failed to stage $(describe "$commit"). The installed app did not change."
    return 1
  fi

  ask_app quit "$commit" || {
    defer_install "$commit" "$?"
    return 0
  }
  # Clear the offer only after exit. A deferred run keeps the same approval.
  rm -f "$state/staged-commit" "$state/approved-commit"
  write_status installing "$commit" "Installing $(describe "$commit")."
  mkdir -p "$HOME/OpenBot/backups"
  previous=""
  backup=""
  restore_target="$target"
  if [[ -d "$legacy_target" ]]; then
    legacy_backup="$HOME/OpenBot/backups/OpenBot-Custom-before-$(short "$commit")-$(date -u +%Y%m%dT%H%M%SZ).app"
    backup="$legacy_backup"
    restore_target="$legacy_target"
    if ditto "$legacy_target" "$legacy_backup"; then
      rm -rf "$legacy_target"
    else
      rm -rf "$legacy_backup" "$staging"
      staging_dir=""
      say "Failed to back up $legacy_target. The installed app did not change."
      write_status install_failed "$commit" "Failed to back up the previous app."
      open -a "$legacy_target" >/dev/null 2>&1 || true
      return 1
    fi
  fi
  if [[ -d "$target" ]]; then
    previous="$target_dir/.Pokebots.previous.$$"
    backup="$HOME/OpenBot/backups/Pokebots-before-$(short "$commit")-$(date -u +%Y%m%dT%H%M%SZ).app"
    restore_target="$target"
    rm -rf "$previous"
    if ! mv "$target" "$previous"; then
      rm -rf "$staging"
      staging_dir=""
      say "Failed to move $target aside. The installed app did not change."
      write_status install_failed "$commit" "Failed to move the previous app aside."
      open -a "$target" >/dev/null 2>&1 || true
      return 1
    fi
  fi

  if ! mv "$staging" "$target"; then
    say "Failed to move staged app into $target. Restoring the previous app."
    rm -rf "$staging" "$target"
    staging_dir=""
    restore_previous_app "$previous" "$backup" "$restore_target" "$target_dir" || true
    write_status install_failed "$commit" "Failed to install $(describe "$commit"). The previous app is back."
    notify "Failed to install $(describe "$commit"). The previous app is back."
    return 1
  fi
  staging_dir=""

  rm -f "$state/started"
  open -a "$target" || true

  if wait_for_start; then
    if [[ -n "$previous" && -d "$previous" ]]; then
      if [[ -f "$previous/Contents/Info.plist" ]]; then
        if ! mv "$previous" "$backup" 2>/dev/null; then
          if ditto "$previous" "$backup"; then
            rm -rf "$previous"
          else
            say "Could not archive the previous app to $backup; leaving it in $previous."
            rm -rf "$backup"
          fi
        fi
      else
        rm -rf "$previous"
      fi
    fi
    echo "$commit" >"$state/installed-commit"
    rm -f "$state/failed-commit" "$state/retry" "$state/built-commit"
    rm -rf "$state/offer"
    say "Installed $(describe "$commit")."
    write_status installed "$commit" "Installed $(describe "$commit")."
    notify "Updated to $(describe "$commit")."
    prune_backups
  else
    say "The new app did not stay up. Restoring the previous app."
    # Not a network failure: no automatic retry, so the app is not restarted again and again.
    echo "$commit" >"$state/failed-commit"
    rm -f "$state/retry" "$state/built-commit"
    rm -rf "$target"
    restore_previous_app "$previous" "$backup" "$restore_target" "$target_dir" || true
    write_status launch_failed "$commit" "$(describe "$commit") did not start. The previous app is back."
    notify "$(describe "$commit") did not start. The previous app is back."
    return 1
  fi
}

# True when the new app is up. It writes `started` with its pid when its window loaded, so the wait ends
# then. An older build writes none: after the limit, a running app counts. An app that was seen and is
# then gone for 2 seconds did not start.
wait_for_start() {
  local limit="${POKEBOTS_START_LIMIT:-20}" i pids pid commit seen=0 gone=0
  for ((i = 0; i < limit * 5; i++)); do
    sleep 0.2
    pids="$(app_pids)"
    if [[ -z "$pids" ]]; then
      if ((seen == 1 && ++gone >= 10)); then return 1; fi
      continue
    fi
    seen=1
    gone=0
    pid=""
    commit=""
    if [[ -f "$state/started" ]]; then read -r pid commit <"$state/started" || true; fi
    [[ -n "$pid" ]] && grep -qx "$pid" <<<"$pids" || continue
    sleep 1
    if grep -qx "$pid" <<<"$(app_pids)"; then
      say "The new app reported its start (pid $pid, commit $commit)."
      return 0
    fi
  done
  [[ -n "$(app_pids)" ]] || return 1
  say "The new app wrote no start marker in $limit seconds. It runs, so it counts as installed."
}

prune_backups() {
  # The names end in a UTC time stamp, so the newest sort last.
  find "$HOME/OpenBot/backups" -maxdepth 1 \( -name 'Pokebots-before-*.app' -o -name 'OpenBot-Custom-before-*.app' \) -type d |
    awk -F- '{ print $NF "\t" $0 }' | sort | cut -f2- |
    awk '{ line[NR] = $0 } END { for (i = 1; i <= NR - 3; i++) print line[i] }' |
    while IFS= read -r old; do rm -rf "$old"; done
}

# The job runs a copy of this script, so a checkout cannot change it during a run.
refresh_own_copy() {
  local copy="$state/bin/custom-auto-update.sh" fresh="$worktree/scripts/custom-auto-update.sh"
  [[ -f "$fresh" ]] || return 0
  cmp -s "$fresh" "$copy" && return 0
  bash -n "$fresh" 2>/dev/null || { say "The job script on main does not parse. Keeping the current one."; return 0; }
  mkdir -p "$state/bin"
  cp "$fresh" "$copy.new" && chmod +x "$copy.new" && mv "$copy.new" "$copy"
  say "Updated the job script from main."
}

# Takes the job script from the fetched `origin/main` before anything else, so a fix on main reaches
# a job whose own copy is stuck (2026-12-19: a stale offer stopped every run before a build). A copy
# that bash cannot parse is not used.
refresh_own_copy_from_main() {
  local copy="$state/bin/custom-auto-update.sh" fresh="$state/bin/custom-auto-update.sh.main"
  refresh_delta_files
  [[ -f "$copy" ]] || return 0
  git -C "$source_repo" show origin/main:scripts/custom-auto-update.sh >"$fresh" 2>/dev/null || { rm -f "$fresh"; return 0; }
  if cmp -s "$fresh" "$copy" || ! bash -n "$fresh" 2>/dev/null; then
    rm -f "$fresh"
    return 0
  fi
  chmod +x "$fresh" && mv "$fresh" "$copy"
  say "Updated the job script from main. The next check uses it."
}

# The helper of the small update and the public keys that it checks a manifest with, from the fetched
# `origin/main`. A file that main does not have is removed, which turns the small update off.
refresh_delta_files() {
  local path copy
  mkdir -p "$state/bin"
  for path in scripts/custom-app-delta.mjs src/main/update-signing-keys.ts; do
    copy="$state/bin/$(basename "$path")"
    if git -C "$source_repo" show "origin/main:$path" >"$copy.new" 2>/dev/null; then
      mv "$copy.new" "$copy"
    else
      rm -f "$copy.new" "$copy"
    fi
  done
}

# The text of a JSON string. A PR title can hold a backslash, a quote or a control character.
json_escape() {
  printf '%s' "$1" | LC_ALL=C awk '
    BEGIN { for (i = 1; i < 32; i++) control[sprintf("%c", i)] = sprintf("\\u%04x", i) }
    {
      if (NR > 1) printf "\\n"
      for (i = 1; i <= length($0); i++) {
        c = substr($0, i, 1)
        if (c == "\\" || c == "\"") printf "\\%s", c
        else if (c in control) printf "%s", control[c]
        else printf "%s", c
      }
    }'
}

# Written whole or not at all: the app reads it at any moment.
write_status() {
  local status="$1" commit="$2" message="$3" busy=false
  # Older jobs also wrote "waiting" after silence. Only a confirmed busy reply allows a fast retry.
  if [[ "$status" == waiting ]]; then busy=true; fi
  printf '{"status":"%s","commit":"%s","message":"%s","at":"%s","busy":%s}\n' \
    "$status" "$commit" "$(json_escape "$message")" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$busy" >"$state/status.json.new"
  mv "$state/status.json.new" "$state/status.json"
}

# Steven asked for no update alerts, so a result goes only to the log and the status file.
# `custom-auto-update-setup.sh --status` shows it.
notify() {
  say "$1"
}

# The race test sources this file to call one function, so run only when executed.
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
  exit
fi
