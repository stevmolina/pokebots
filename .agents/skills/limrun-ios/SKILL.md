---
name: limrun-ios
description: Default way to test the Pokebots native iOS app, on a Limrun cloud iPhone with one command. Use it last, after the free Android check, for any iOS check, screenshot or recording of the native app or the Expo dev client, before a local simulator.
---

# Limrun iOS session

One command starts a cloud iPhone with the dev client, local Metro, and
Fast Refresh. Edit JS, see it on screen in seconds, stop with one command.

## Cloud first

A rented iPhone is the last step, not the first. Finish and fix the change on the cheaper
devices, then do one short pass here. The order is in
[`apps/mobile/AGENTS.md`](../../../apps/mobile/AGENTS.md).

Use a cloud iPhone for every iOS check. Each session gets its own phone, so
agents do not wait for each other. Use a local simulator only when:

- the developer asks for it;
- a script needs a local `agent-device` command, such as the screenshot runner
  in `ios-preview-capture`;
- `lim` cannot be used: no login and no way to sign in, or no credits.

Say which one applies. A busy local simulator is a reason to use the cloud, not
to wait.

## Run from a server agent

Run Limrun and Metro in the server worktree. Use the server's own Limrun login.
For a new server, run `lim login` there and approve the browser session for that
server. GitHub Actions supplies the iOS dev client, and Limrun runs it on a
cloud phone. Use a persistent terminal session such as `tmux` for
`start --hold` if your command tool has a time limit.

## Before the first start

- Install dependencies in this checkout: `bun install --frozen-lockfile`.
  Without it Metro never turns healthy (missing `expo/config-plugins`).
- `lim` must be logged in (`lim ios list` works). If not, run `lim login`.

## Commands

```bash
node scripts/mobile-cloud/limrun-session.mjs start --hold   # run in the background
node scripts/mobile-cloud/limrun-session.mjs status
node scripts/mobile-cloud/limrun-session.mjs tree
node scripts/mobile-cloud/limrun-session.mjs screenshot <file>
node scripts/mobile-cloud/limrun-session.mjs reload
node scripts/mobile-cloud/limrun-session.mjs stop
```

`start` finds the newest green `mobile-dev-client` run (any branch;
`--run-id` overrides), caches the iOS `.app` under
`.openbot-build/limrun-ios/apps/<run-id>/`, then starts Metro (log to
file, big heap), the buffering proxy, the phone, the reverse tunnel,
installs, opens the dev-client URL, and taps through overlays until the
home screen shows. The second `start` reuses the cached `.app`, so it is
faster. State lives in `.openbot-build/limrun-ios/state.json`.

Run `start --hold` as a background command. It keeps running until Metro or
the proxy exits, so your agent stays Metro's owner. Without it, a Mac that
stops orphaned dev servers kills Metro a few minutes after `start` returns:
the phone's hidden pages stop loading and every server shows "Reconnecting".

## Loop

Edit code, wait about 3 s for Fast Refresh, check with `tree` or a
screenshot. When Fast Refresh misses, run `reload` (reopens the
dev-client URL).

Drive the app with `lim` and the phone id from
`.openbot-build/limrun-ios/state.json`:

```bash
ID=$(node -e 'console.log(require("./.openbot-build/limrun-ios/state.json").phoneId)')
lim ios tap-element --ax-label "Continue with email" --id "$ID"
lim ios type "not-an-email" --id "$ID"
```

Select elements by accessibility label (`--ax-label`, as shown by
`tree`), never by coordinates.

## Live view

A live view of the cloud iPhone is the Device pane in Pokebots (Chat > Device). Point the user there. Do not open Limrun console links in the Browser pane.

## Rules

- Run `stop` in the worktree where you started the phone. Phones cost credits.
- If a failed start leaves a phone without local state, use `lim ios list` and
  delete only the phone you started by its exact ID.
- Never print, cat, or grep `~/.lim/config.yaml` or any key.
- The script picks free ports, so sessions in other worktrees do not clash.
- A native code change needs a new dev-client build from the
  `mobile-dev-client` workflow, not just Metro. Dispatch it with
  `gh workflow run mobile-dev-client.yml`, then `start --run-id <id>`.
- Markers for screen checks go in
  `packages/i18n/src/messages/en/mobile/auth.ts`. Revert them.

## Sign-in

Open a Mobile Connect link on the phone with `lim ios open-url`, then tap Connect.
If Connect says "A required entitlement isn't present", the dev client was built
unsigned (no Keychain access); use a build from a run that signs to run locally.

## Harmless noise

- Dead simulator camera (no image).
