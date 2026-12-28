# Joined server performance on a slow network

A repeat read of a large chat took 322 ms after a change to the read position.
The same read took 2,335 ms before the change. The response was 179 times smaller.
The operation was 7.3 times faster. A first open still took about 2.34 seconds.

## Measurements on 2026-12-28

Each value is the median of three runs. The baseline was f80ea4a2e with the measurement
code added. Each run used a new authenticated desktop transport and a local Team API
host. The bridge applied a 280 ms round trip and a separate 256 kbit/s queue in each
direction. The agent reader supplied 50 synthetic messages with about 210 KB of text.
The host applied its normal authorization, wire projection and compression. Times end
after the desktop transport decodes the data. Sizes count encoded RPC frames.

| Operation | Before | After | Bytes before → after |
| --- | ---: | ---: | ---: |
| Open the chat | 2,347 ms | 2,344 ms | 64,796 → 64,841 received |
| Change the read position | 2,335 ms | 322 ms | 64,800 → 362 received |
| Read the same page again | 2,335 ms | 320 ms | 64,796 → 362 received |
| Remove a message at the same revision | 2,294 ms | 2,302 ms | 63,534 → 63,581 received |
| Send 12 concurrent model reads on a new bulk channel | 937 ms | 493 ms | 20,400 → 4,149 sent |

For the read position, the request grew from 283 to 339 bytes. The total for both
directions fell from 65,083 to 701 bytes, a factor of 93. A request still needs a
round trip. Even with no other delay, 280 ms limits the gain on this read to 8.3 times.
A 100-fold reduction in time would require a local result within 23 ms. A local
result alone cannot confirm a change that another device made.

Run `bun scripts/team-protocol-v10-e2e.ts --slow-link` for the limited link.
The report is in `.openbot-build/team-protocol-v10-e2e/report.json`. Without the flag,
the same checks run without a rate limit. Run `bun scripts/mobile-task-requests-e2e.ts`
for request counts in `.openbot-build/mobile-task-requests/report.json`.

## What earlier checks missed

- The benchmark in `scripts/perf-100x-e2e.ts` constructed one full capability list.
  The desktop sent 12 while it waited for the first reply. The ordered channel now
  carries the list first and references it in later requests. The host stores the list
  before dispatch. A missing key still gets the existing 409 recovery.
- The saved desktop chat in #728 improves first display. A read receipt could still
  cause another full download. A host and client with `conversation-page-reuse-v1`
  now check the exact authorized wire page except the read position. A different
  message, reference, thread or revision requires a full reply. Older peers retain
  full replies. The host still does the read on each request.
- The combined task route in #703 skipped the phone. The phone task loader with
  injected replies used five requests for an empty list. It now uses one. A single
  user thread took two with a summary and five on the old path. The separate read
  marks query is outside these counts.
- The reconnect check in `scripts/reconnect-latency-e2e.ts` models 13 round trips.
  It does not time an actual reconnect. The web client can still start a page read
  on pointer down and another on selection before the first finishes. An in-flight
  page cannot validate a second request yet.

## Diagnose an incident

Use the same time range in the connection report and the desktop file
`logs/main/main.log`. Look for `[slow-call]`. The web client's connection diagnostics
and the phone support log also receive request timings. No new reporting service
receives these records.

- Check `WebRTC request sample` or `rpc-sample` for each 20 completed calls. The
  sample includes fast calls. Compare elapsed span, median, 95th percentile, peak
  outstanding calls, failed calls, bytes and page reuses. The desktop outstanding
  count covers all servers in the transport. A partial sample ends on disconnect.
- Check `queueMs` for background reads. Desktop reports waits over the slow threshold.
  Mobile includes the local queue wait in its request line.
- Check `prepareMs` for work before the first send, including waits inside the
  transport. Check the connection log separately for ticket, signaling and ICE times.
- Compare `exchangeMs` to `serverMs`. Their difference, `wireMs`, includes client
  bridge waits, retries, serialization and transfer. It cannot identify packet loss
  on its own. Large replies and many simultaneous calls can block the link.
- Check `finishMs` for work after the frame arrives, including decompression, file
  handling and decoding. Rendering occurs later. By default, a failure, 500 ms
  duration or a 256 KiB frame triggers a detailed client record. Route templates
  omit query values. The server hash groups desktop records without the raw ID.

## Limits

The bridge replaces the physical network. These results exclude Signal, ICE, TURN,
packet loss, rendering and live server load. Five public HTTPS requests per service
from the Linux runner gave median times to first byte of 631 ms for the account
service root (200), 564 ms for the app redirect (302), and 598 ms for the Signal
root (404). The last path is not a WebSocket handshake. No signed-in device log was
available. The Contabo SSH alias did not resolve. No production outage rate can be
inferred from these checks.
