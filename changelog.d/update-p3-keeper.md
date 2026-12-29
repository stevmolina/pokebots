### Added

- A Docker server with a keeper container can keep Codex and Claude turns running while an update
  replaces the app. It is off by default: set `KEEPER=1` and run `openbot-vps-update setup --recreate`.
