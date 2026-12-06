# Limrun cloud-phone bench: baseline

Repeatable timing script for the Pokebots native app (Expo dev client)
on a Limrun cloud iPhone. This file is the BASELINE. Rerun the same
script after each speed fix and compare against the medians below.

## Baseline result (2026-12-06)

# limrun bench

Metro: http://10.244.226.32:57093 · app: Pokebots.app · 2026-12-06T02:35:43.470Z

Global stages (measured once, no phone minutes for the bundle rows):

- phone_ready: 1.8s
- metro_build_cold: 1.7s (51882106 bytes)
- metro_build_warm: 0.2s (51882106 bytes)

| stage | run 1 | run 2 | run 3 | median |
|---|---|---|---|---|
| install | 35.5s | 35.0s | 35.2s | 35.2s |
| first_load | 35.1s | 23.0s | 22.9s | 23.0s |
| save_to_screen_auto | 2.3s | 2.4s | 2.4s | 2.4s |
| save_to_screen_reload | n/a | n/a | n/a | - |

retries: {}

Bundle size: 51,882,106 bytes (iOS dev bundle,
`node_modules/expo-router/entry.bundle` with the dev-client query Metro
itself advertises; fetched directly from local Metro with curl, no phone).

Phone minutes used: about 8 (one phone for 6.5 min: create 1.7s,
install x3, first_load x3 incl. overlay taps, auto polls x3;
plus about 1.5 min for one failed run and one debug phone, both deleted).

Median per stage: install 35.2s, first_load 23.0s,
save_to_screen_auto 2.4s, save_to_screen_reload n/a (auto push worked,
so no reload was needed in any run).

Notes:

- Run 1 first_load (35.1s, 3 overlay taps) includes the first-launch
  Expo dev-menu intro ("Continue") plus the dev-menu sheet and a
  transient "Link unavailable" interstitial (each "Close"). Runs 2-3
  needed 1 tap each. The script taps through these automatically and
  counts taps per run in the JSON (`tapsFirstLoad`).
- metro_build_cold is the first fetch after a Metro restart (Metro disk
  cache warm, transform cache cold). metro_build_warm is the second
  fetch of the same URL.
- save_to_screen_auto beat the 60 s budget in every run: the marker
  reached the screen in ~2.4 s over the hot-reload WebSocket, so the
  reload stage never ran.
- No `lim` command needed a retry in the baseline run.

## How to rerun

```sh
# Metro must run locally first (port 8091 here; log to a file, never pipe to head).
NODE_OPTIONS="--max-old-space-size=8192" bunx expo start --port 8091 --dev-client

# Full baseline: local Metro + reverse tunnel + buffering proxy, 3 runs.
node scripts/mobile-cloud/limrun-bench.mjs --runs 3 \
  --remote-port 57093 --proxy-port 8092 \
  --json-out docs/mobile-cloud/limrun-bench-result.json

# Point at a remote Metro instead (no tunnel, no proxy):
node scripts/mobile-cloud/limrun-bench.mjs --runs 3 --no-tunnel --no-proxy \
  --metro-url http://<host>:<port> \
  --json-out docs/mobile-cloud/limrun-bench-result.json

# Reprint the table from a saved JSON report:
node scripts/mobile-cloud/limrun-bench.mjs --report-only docs/mobile-cloud/limrun-bench-result.json
```

The script owns the whole lifecycle: buffering proxy, phone create,
`lim ios reverse`, install, open-url, element-tree polling with
overlay tap-through (by element frames via `tap-element`, never
coordinates), marker write and revert, phone delete. The change marker
is ` (bench-<n>)` appended to the home subtitle in
`packages/i18n/src/messages/en/mobile/auth.ts`, reverted after every run.
`--runs N` sets the iteration count; `--metro-url` selects the Metro
the phone fetches.

## Raw JSON

```json
{
  "startedAt": "2026-12-06T02:35:43.470Z",
  "metroUrl": "http://10.244.226.32:57093",
  "runs": 3,
  "appPath": "/tmp/limbench-dl/ios-dev-client/iosapp/Pokebots.app",
  "bundlePath": "node_modules/expo-router/entry.bundle?platform=ios&dev=true&hot=false&lazy=true&transform.engine=hermes&transform.bytecode=1&transform.routerRoot=src%2Fapp&transform.reactCompiler=true&unstable_transformProfile=hermes-stable",
  "bundle": {
    "coldMs": 1736,
    "warmMs": 151,
    "bytes": 51882106
  },
  "phone": {
    "id": "ios_useb_01m94ka7pcfhzra7xb6eef6npk",
    "createMs": 1796
  },
  "iterations": [
    {
      "n": 1,
      "installMs": 35534,
      "firstLoadMs": 35078,
      "autoMs": 2346,
      "autoFound": true,
      "reloadMs": null,
      "attempts": {
        "firstLoad": 12,
        "auto": 2
      },
      "tapsFirstLoad": 3
    },
    {
      "n": 2,
      "installMs": 35040,
      "firstLoadMs": 23016,
      "autoMs": 2422,
      "autoFound": true,
      "reloadMs": null,
      "attempts": {
        "firstLoad": 9,
        "auto": 2
      },
      "tapsFirstLoad": 1
    },
    {
      "n": 3,
      "installMs": 35208,
      "firstLoadMs": 22907,
      "autoMs": 2395,
      "autoFound": true,
      "reloadMs": null,
      "attempts": {
        "firstLoad": 9,
        "auto": 2
      },
      "tapsFirstLoad": 1
    }
  ],
  "retries": {},
  "endedAt": "2026-12-06T02:39:09.966Z"
}
```
