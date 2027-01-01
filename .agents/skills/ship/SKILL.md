---
name: ship
description: Open a pull request for a finished branch and squash-merge it to main. Use when the user asks to ship a change or merge its pull request.
---

# Ship

Use the verification already done for the change. Turn on auto-merge for low-risk changes. GitHub merges them when the required check
passes. Automated reviews are background feedback.

1. Read `AGENTS.md` and the instructions for changed directories. Check `git status` and
   `git branch --show-current`. Work on a branch separate from `main`.
2. Fetch `origin/main` and inspect `git diff origin/main...HEAD`. Commit only the intended
   changes. Fix known defects before pushing. For a UI change, attach before and after
   screenshots. Reuse the smoke evidence when available.
   Run `bun run check:prepush` before the push: it runs knip only when the change can fail it,
   and it skips knip otherwise. Fix what it reports.
   Right before the push, run `git fetch && git rebase origin/main` and fix conflicts there.
   Use one PR per task, not one per small change.
3. Push the branch with `git push -u origin HEAD`. Use the existing PR or open one against
   `main`. Use `.github/PULL_REQUEST_TEMPLATE.md`. Name the affected areas, verification,
   model and harness. Link the PR in T3 when the tool is available.
   Do not open a draft after the user's go. A review that cannot run does not hold the PR.
   Before you edit a shared file (CI, contracts, a shared service), claim the area in the
   project room.
   For a small UI change (style, text, icon, layout), one before and after screenshot is the proof:
   no recording, no device run, no reviewer agent.
4. Read the PR state, mergeability and head SHA with
   `gh pr view <pr> --json state,isDraft,mergeable,headRefOid`. If GitHub reports
   `CONFLICTING`, rebase on `origin/main`, resolve the conflict and push.
   If GitHub reports `UNKNOWN`, query again when it has calculated the merge state.
5. Turn on auto-merge: `gh pr merge <pr> --squash --auto`. `main` requires the check
   `All required checks pass`; it does not require the branch to be up to date (`strict`
   is off), so a merge does not restart CI on every waiting PR. GitHub merges when the
   check passes. Automated reviews do not hold up the merge. Do not use `--admin`,
   force-push or change branch protection.
6. Stay with the PR until it merges, with one background watch. Do not wait for CI in a foreground loop (`sleep`,
   `until`, repeated `gh pr checks`). Start one background command,
   `gh pr checks <pr> --watch --fail-fast --interval 30`, or `watch_pull_request` in T3.
   Then continue other work or end the turn. The end of the watch wakes you.
   Give up after 30 minutes and say why (what failed, what you tried).
7. When a required check fails, read `gh run view <run> --log-failed`, fix the cause and push.
   For a flaky job, use `gh run rerun <run> --failed` one time. When the failure is in files
   that the PR does not change, it comes from `main`: fix `main` in a separate PR. Do not
   ask the user to merge with a failed required check.
8. Check `gh pr view <pr> --json state,mergeCommit` for `MERGED`. Report the PR, merge commit
   and verification. The work ends here. Do not wait for app builds, TestFlight, server installs or
   device checks, unless the person asked for a release or deployment. For an app change, read the
   install status one time, as `AGENTS.md` says, and report merged and installed separately.

Ask before merging changes that can lose user data, expose secrets or be hard to reverse.
Ask when a merge conflict needs a product decision.
