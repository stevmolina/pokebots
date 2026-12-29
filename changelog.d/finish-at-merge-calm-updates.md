### Changed

- A coding request now ends when its pull request is merged. The agent reports what is merged and does not wait for app builds, TestFlight or server installs, unless you ask for a release or deployment.
- A server installs updates by itself one time each night at most, from 04:00 to 06:00 UTC by default. When agents work through the whole window, the update waits for the next night. For an urgent fix, use Install in Server Settings > Updates at any time.

### Fixed

- On a server that keeps agents running through updates, a long command that an agent left in the background now survives an update after its turn ended.
