# Connection findings

## Reconnect checks on 2026-12-29

The original client at `ed3077aa7` took 15.0 seconds to fail when a local HTTP server
accepted a second request on a reused socket and sent no answer. It also took 15.0 seconds
to fail when the server sent headers and only part of the JSON. A working answer after
4.5 seconds succeeded. On Redroid, with the account service returning four errors and
then a ticket, the fifth request arrived after 32.0 seconds. These are separate tests.

The installed Expo 58.0.17 source in `ios/Expo/Fetch/ExpoFetchModule.swift` keeps a lazy
`URLSession` for requests from the module. This allows reuse. The test does not show
whether iOS reused a dead connection on a real network change.

To check the working path separately, run
`bun scripts/mobile-reconnect-e2e.ts --latency=175 --runs=3`. Its two modes compare
the peer with and without saved connection hints. Both modes use the current code.
Compare the same mode across revisions. The test uses local WebRTC and simulated
network delays. It does not measure an iPhone in Buenos Aires or compare with T3 Code.

### Read the phone report

On the phone, open Settings → Support. Use the UTC time and attempt number for requests that failed
before Signal assigned a connection. After that, match the eight hex digits in `peer` with the
host's `device-peer` line. The host's `id` is local to the host. A phone without a connection
cannot send a report. An owner's phone sends recent attempts to that server after it connects.
An older server still receives the original report without these extra fields.

The durations are in milliseconds. Account time includes any early session request. Signal time
includes opening the socket and waiting for the ready message. These can overlap. ICE measures
the path from the offer to connectivity. Authentication starts when the data channels open.
Reads end when the agent list is available, or after the compatibility check on a kept path.
Do not add these times to get the total. A missing stage was skipped or did not report a time.
A fresh retry can get a ticket while a later stage still fails.

## Earlier measurements

Why desktop and iOS show "Reconnecting, retry 1 of 5" and stay unusable for seconds.
Measured 2026-12-06. Diagnostics landed in PR #434: every attempt and drop now writes a safe
record (see `packages/team-client/src/connection-log.ts`), so the next round of numbers comes
from real use, not from a harness.

## Top causes, ranked

| Rank | Cause | Numbers | Who feels it |
| --- | --- | --- | --- |
| 1 | Server installs stop the host | 15 installs in the log: downtime p50 38.6 s, p90 296 s, max 634.4 s, total 1,794 s. `finalSync` (rsync with the container stopped) is p50 14.8 s, p90 135.1 s; `online` adds p50 9.9 s. One Dec 3 rollback took 634.4 s | Every client of that server, at once |
| 2 | Retry waits are long next to a 1-minute install | Attempts wait 2, 4, 8, 16 s (plus up to 20% jitter), then a 30 s cooldown, then the cycle repeats (`packages/team-client/src/remote-recovery.ts`). A 69-163 s install spans all 5 retries and one cooldown before a client finds the host again | Desktop, web, mobile |
| 3 | Mobile replaces the peer after a short background | After 160 s away (`REMOTE_PEER_LOST_AFTER_MS` = 120 s Signal idle close + 30 s reconnect grace + 10 s margin, `packages/team-client/src/remote-peer.ts`) the first attempt is a full reconnect, not a resume. The foreground attempt budget is 15 s (`FOREGROUND_ATTEMPT_MS`); the harness measured a dead attempt cancelled at 15,018 ms with 0 ms to network restore on the second attempt | Mobile |
| 4 | The Mac app is reinstalled on every merge | The launchd autoupdate builds and reopens the app 1-12 times a day. Each reopen is a cold start and a cold reconnect. Not a code defect; it multiplies cause 1 and 2 on Steven's Mac | Desktop (Steven) |

## What the server numbers say

`bun scripts/server-connection-events.ts --days=14` (read-only, over ssh to Contabo):

```text
Host installs: 15 (1 rolled back)
Downtime: p50 38.6 s, p90 296 s, max 634.4 s, total 1794.4 s
  stop       n= 13  p50    1.2 s  p90    2.3 s  max    4.9 s
  finalSync  n= 13  p50   14.8 s  p90  135.1 s  max  147.3 s
  start      n= 13  p50    0.8 s  p90    1.5 s  max   19.4 s
  online     n= 13  p50    9.9 s  p90   17.8 s  max  475 s
Probe failures: 9 (all line up with installs)
```

Worst installs: Dec 3 rollback 634.4 s (finalSync 135.1 s, online 475 s), Dec 4 162.6 s
(finalSync 147.3 s), Dec 3 136.2 s (finalSync 115.7 s), Dec 6 68.7 s (finalSync 56.2 s).
The precopy step is meant to shrink `finalSync`; the install script logged "The precopy job
did not start", so the stopped copy carries the whole tree. Fixing precopy is the single
biggest cut available: at the old ~10 s downtime, most installs would fit inside one retry
wait and users would see one brief reconnect, not five.

## Service latency from this Mac

Five reads of `https://api.pokebots.xyz/` and three of `https://signal.pokebots.xyz/` with
`curl -w`: DNS 2-100 ms, TCP connect 236-386 ms, TLS done at 488-659 ms, first byte at
822-1,016 ms. TCP at ~250 ms says the path from this Mac is long (this Mac reaches the
internet through a proxy), so these numbers bound the ticket and Signal-open steps from
below for Steven's Mac; they are not a Europe-wide sample. A ticket read needs a signed-in
session, so ticket, Signal WSS open and TURN timings per stage wait for the new client log,
which records them per attempt.

## Mobile foreground budget

`bun scripts/mobile-foreground-budget-e2e.ts` (pure harness, no device):

```text
{"timeoutMs":15018,"networkRestoreMs":0,"attempts":2}
```

A foreground attempt that never answers is cancelled at the 15 s budget, its bridge reads
are cancelled, and the next attempt starts at once. The cost a user feels after a background
longer than 160 s is therefore: full peer replacement + workspace reads, with a 15 s worst
case per dead attempt before the retry waits of cause 2 begin.

## Ranked fixes

1. Done on 2026-12-22: an install copies only the app state (about 450 MB), so there is no precopy.
   Before: fix the install precopy so `finalSync` returns to about 10 s. Server script, outside this
   repo's client code; the server-events script already proves the gain.
2. Keep the workspace usable from cache during a reconnect on every client. Desktop already
   shows the saved frame; mobile records `cached`/`blocked` now, so the next change can gate
   on data. Do not start the retry countdown while cached content is usable.
3. Resume instead of replace on short mobile backgrounds: raise the resume window or keep
   the peer warm where iOS allows it, so a 3-minute background is a check, not a reconnect.
4. Shorten the first retry wait (2 s) only after 1-3 land; with installs at ~10 s, one short
   wait finds the host again.

## Not measured, and why

| Item | Why not |
| --- | --- |
| `bun run perf:remote`, host-restart, mobile-reconnect and web-reconnect harnesses on a local stack | They need this worktree's dev stack (`bun run dev:test-client`) plus a browser/simulator run. The repo rule is to keep local checks narrow and leave heavy runs to CI; the stack was not started on Steven's Mac for this pass. Commands are in the header of `scripts/remote-sync-perf-e2e.ts` |
| Desktop cold start and sleep/wake timings from the new NDJSON log | The log starts with PR #434. After the autoupdate installs that build, run `bun scripts/connection-report.ts` on `~/Library/Application Support/Pokebots/logs/remote/connections.ndjson` |
| Mobile background returns at 30 s / 3 min / 10 min and network loss on a simulator and on Steven's iPhone | Needs a simulator boot and the real device through the T3 device panel. Not run in this pass; the 160 s replace threshold and the 15 s budget above are the code values the device runs will confirm |
| Ticket, Signal WSS and TURN stage timings with a signed-in session | No credentials were used. The client log now records the stages per attempt |
| ICE candidate (relay share) in real use | The record field exists; `remote-peer.ts` does not yet report the selected candidate type into it. That is the known gap named in PR #434 |

## How to re-measure

```sh
bun scripts/server-connection-events.ts --days=14
bun scripts/connection-report.ts            # desktop NDJSON, after PR #434 is installed
bun scripts/connection-report.ts --file=<exported web/mobile log>
bun scripts/connection-log-e2e.ts           # the record contract
```
