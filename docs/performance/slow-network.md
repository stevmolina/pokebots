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

### Changed messages only

With `conversation-page-delta-v1`, a changed page sends its changed messages, not the whole page. Same link and
chat as above, one run of `bun scripts/team-protocol-v10-e2e.ts --slow-link` for each column:

| Read the page after | Before | After | Bytes received before → after |
| --- | ---: | ---: | ---: |
| A deleted message | 2,302 ms | 339 ms | 63,581 → 625 |
| An edited message | full page | 338 ms | full page → 796 |
| A new message that quotes an old one | full page | 401 ms | full page → 2,301 |
| A visit to another chat, and one new message | full page | 344 ms | full page → 832 |

- The host reads, authorizes and projects the page for the member as before, on each request. Then it compares the
  hash of each message with the page that it sent on this connection (`src/main/conversation-page-delta.ts`). It
  keeps the hashes of 32 pages, and no text.
- The client keeps the last page of 12 chats for each connection, 2 million characters at most, for 5 minutes
  (`packages/team-client/src/conversation-page-reuse.ts`). Before, it kept one chat for 1 minute. A delete on this
  device and the end of the connection clear them.
- The client names the page that it holds, and applies changes to that page only. A new connection, a page that
  the host does not remember, and an older peer get the full page. After an answer that does not fit, the client
  drops its page and the next read is full.
- A read still needs one round trip. The first open of a chat still needs the full page.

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

## Chat preview

A chat that the device has no copy of shows its newest messages before its full page
(`conversation-preview-v1`). The contract is in
`packages/contracts/src/team-protocol/conversation-preview-v1.ts`, and the host part in
`src/main/team-api/conversation-preview.ts`.

- The limit counts the encoded reply on the wire. Desktop and web ask for 4 KiB, which takes 128 ms at
  256 kbit/s after the round trip. The phone cannot decompress a reply, so it asks for 8 KiB.
- The preview goes on the fast channel, just before the request of the full page. There is no extra round
  trip. The full page arrives later by about the time of the preview.
- The client shows a preview no sooner than 150 ms after its request. On a fast link the full page is there
  first, so the chat has no second step. A chat with a copy on the device asks for no preview.
- When the newest message alone is too large, the preview has the end of its text. A chat opens at its
  bottom, so that is the part that the person sees, and it does not move when the start arrives. The
  message has a note, and it has no copy action until it is complete.
- A preview is for display only. No cache, read mark, older-page read or streamed text uses it.
- Side threads do not have a preview yet.

`bun scripts/team-protocol-v10-e2e.ts --slow-link` checks the size, the order and the text over the real
Team API and transport. The `cold` cases of the benchmark below use a preview, and `cold.olderHost` has a
host that gives none. `clickToFull` is the time until the client has the full page.

Milliseconds from the click to readable text, p50 / p95, for a chat with no copy. GitHub runners measured d9c0d97ed and
this change one after the other in the same job on 2026-12-28. No text failed to show.

| Chat | Before | After | Openings |
| --- | ---: | ---: | ---: |
| Desktop, slow, typical page | 731 / 744 | 492 / 506 | 120 |
| Desktop, slow, large page | 2,366 / 2,379 | 450 / 455 | 60 |
| Desktop, local, typical page | 79 / 91 | 79 / 93 | 120 |
| Web client, slow, typical page | 727 / 748 | 437 / 448 | 120 |
| Web client, slow, large page | 2,351 / 2,387 | 365 / 369 | 60 |
| Web client, local, typical page | 177 / 192 | 180 / 193 | 120 |

The full page arrives about 100 to 125 ms later than from a host that gives no preview.

## Visible time benchmark

This benchmark measures what a person sees: the time from a click to readable text, and the time
from received text to visible text. The command builds the page and runs all cases:

```sh
bun run perf:web --phases=chat --samples=120
```

The report is `.openbot-build/web-client-perf/report.json`, under `chat`. Each value has `count`,
`failures`, `p50`, `p95` and `max` in milliseconds. A text that does not show in 20 seconds is a failure.

- `--compare=<report.json>` prints the change from an earlier report.
- `--surfaces=web,desktop` selects the web client, the desktop renderer or both.
- `--cases=web.slow.typical` runs only the cases whose name contains one of the parts.
- `--reuse-build` uses the page of the last run and adds its cases to that report. Do not use it after
  a change to the app code.
- `--browser-executable=<path>` uses an installed Chromium when Playwright does not have its own version.

To compare two branches, run the same command on both, and pass the first report with `--compare`.
The script finds text only through the page that a person sees, so it does not need the app diagnostics.

The cases:

- `local` has no link delay. `slow` has a 280 ms round trip and 256 kbit/s in each direction.
- `typical` messages have 600 characters. `large` messages have 4,200, so a page is about 210 KB.
- `warm` opens a chat that the client loaded before. `cold` opens a chat for the first time. The client
  can read ahead when the mouse button goes down, 60 ms before the click.
- `clickToReadable` ends at the first finished frame with readable text of the clicked chat.
  `clickToFresh` ends when the frame shows a message that the host added just before the click.
- `receivedToPainted` starts when the client gets a part of an answer, and ends when that part is
  readable. The answer has 30 parts, 50 ms apart, and each part names its type as a current host does.
  `natural` is the default response style. Both styles show an answer while it streams.

### Baseline on 2026-12-28, before answers showed as they arrive

Each value is the 50th / 95th percentile in milliseconds. The app code is main at 720622620 without the
new diagnostics. No text failed to show. The Linux server has 4 shared processors, and the run was limited to
one processor and 2 GB. Compare a branch only with a run on the same computer. The cases ran in parts with
`--reuse-build`, and large warm cases used 100 samples and large cold cases 40.

| Open a chat | Click to readable | Click to fresh | Samples |
| --- | ---: | ---: | ---: |
| web, local, typical, warm | 377 / 473 | 390 / 496 | 120 |
| web, local, typical, cold | 418 / 486 | 418 / 486 | 120 |
| web, slow, typical, warm | 223 / 288 | 826 / 913 | 120 |
| web, slow, typical, cold | 1,024 / 1,210 | 1,024 / 1,210 | 120 |
| web, slow, large, warm | 248 / 337 | 2,524 / 2,673 | 100 |
| web, slow, large, cold | 2,706 / 2,893 | 2,706 / 2,893 | 40 |
| desktop, local, typical, warm | 194 / 256 | 202 / 261 | 120 |
| desktop, local, typical, cold | 231 / 283 | 231 / 283 | 120 |
| desktop, slow, typical, warm | 146 / 186 | 764 / 813 | 120 |
| desktop, slow, typical, cold | 827 / 879 | 827 / 879 | 120 |
| desktop, slow, large, warm | 153 / 228 | 2,383 / 2,488 | 100 |
| desktop, slow, large, cold | 2,451 / 2,591 | 2,451 / 2,591 | 40 |

| Read an answer | Received to painted | First part only (4 answers) | Parts |
| --- | ---: | ---: | ---: |
| web, local, natural | 1,376 / 2,241 | 2,300 / 2,504 | 120 |
| web, local, classic | 903 / 1,502 | 234 / 314 | 120 |
| web, slow, natural | 3,449 / 4,238 | 4,277 / 4,362 | 120 |
| web, slow, classic | 929 / 4,843 | 4,882 / 5,211 | 120 |
| desktop, local, natural | 1,316 / 2,149 | 2,191 / 2,317 | 120 |
| desktop, local, classic | 484 / 636 | 390 / 488 | 120 |
| desktop, slow, natural | 2,804 / 3,719 | 3,719 / 3,820 | 120 |
| desktop, slow, classic | 720 / 2,972 | 302 / 810 | 120 |

In this baseline, the natural style showed an answer only when it was complete, and the web client held
streamed text while it read the page of the chat. The parts of the answer had no type.

### Comparison on 2026-12-28

GitHub runners measured both versions, one after the other in the same job. "Before" is main at 4bd73a96b. "After" is
main at 7c78ac99e, with #843, #844, #845 and other changes of that day. Each value is the 50th / 95th percentile in
milliseconds. No text failed to show. These times are not comparable with the baseline above: the computer is faster.

| Received text to painted text (120 parts) | Before | After |
| --- | ---: | ---: |
| web, local, natural | 877 / 1,563 | 28 / 33 |
| web, local, classic | 280 / 342 | 27 / 32 |
| web, slow, natural | 2,225 / 2,763 | 28 / 42 |
| web, slow, classic | 2,561 / 2,876 | 27 / 40 |
| desktop, local, natural | 882 / 1,577 | 24 / 34 |
| desktop, local, classic | 284 / 397 | 25 / 34 |
| desktop, slow, natural | 1,883 / 2,092 | 30 / 35 |
| desktop, slow, classic | 317 / 666 | 30 / 35 |

Opening a chat did not become faster:

| Click to readable text | Before | After | Samples |
| --- | ---: | ---: | ---: |
| web, local, typical, warm | 141 / 164 | 148 / 167 | 120 |
| web, local, typical, cold | 151 / 162 | 160 / 172 | 120 |
| web, slow, typical, warm | 85 / 102 | 86 / 104 | 120 |
| web, slow, typical, cold | 710 / 731 | 710 / 731 | 120 |
| web, slow, large, warm | 91 / 109 | 92 / 110 | 40 |
| web, slow, large, cold | 2,364 / 2,400 | 2,365 / 2,396 | 40 |
| desktop, local, typical, warm | 68 / 81 | 66 / 82 | 120 |
| desktop, local, typical, cold | 81 / 93 | 81 / 93 | 120 |
| desktop, slow, typical, warm | 47 / 55 | 47 / 55 | 120 |
| desktop, slow, typical, cold | 730 / 746 | 728 / 741 | 120 |
| desktop, slow, large, warm | 35 / 45 | 36 / 46 | 40 |
| desktop, slow, large, cold | 2,324 / 2,337 | 2,325 / 2,332 | 40 |

In the reply baseline of the section above, the mock host did not put the live answer in the page of the chat. A real host
saves each part before it sends it. On a slow link, each page read then removed the text, which a real host does not
cause. This comparison uses a mock host that keeps the live answer.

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

### Visible time of opens and sends

Each device also writes one line for each chat open and each send, fast or slow. The desktop writes to
`logs/main/main.log` as `[slow-call]`, at most one minute later. The web client adds the lines to its
connection log. The phone adds them to its support log. A line has fixed names, times and a random
action ID only:

```text
chat-open 5f0c21aa done cache=hit readable=48ms fresh=903ms
send 91be07d3 done pending=31ms receipt=640ms firstText=2210ms answer=2290ms
```

- `readable` is the first finished frame with a readable message of the clicked chat. `fresh` is the
  first such frame with the current page of the server in place. `cache` says whether the device had
  messages of the chat before the server replied.
- `pending` is the first frame with the sent message. `receipt` is the reply of the host. `firstText` is
  the receipt of the first answer text. `answer` is the first frame with answer text.
- `superseded` means that the person left the chat first. `hidden` means that the window was not visible.
  `empty`, `failed`, `no-text` and `timeout` (60 seconds) also have no result. Only `done` counts in the
  percentiles.
- The host writes `User message stages.` with the same action ID. Its times count from the
  receipt on the host: `stored`, `pickedUp` (from the queue), `providerStart`, `firstOutput` (also
  thinking and tool steps) and `firstText`. The ID is a hash of the ID that each send already has, so the
  Team API did not change. A message that joins a running turn has no host line.
- All times are durations on one device. Do not subtract the times of two devices to get a clock offset.
  Compare durations: `receipt` minus the `stored` time of the host is the time of the link and the queue
  of the client.
- The phone starts an open at the last touch in the second before the chat opens, or else when the chat
  mounts. Its frames are an estimate: React Native does not say when the screen shows a view, and an
  answer counts when its row is in the list, also when the person scrolled away.

## Limits

The visible time benchmark uses a mock host and a simulated link in the page, not WebRTC. It runs the real
web client and the real desktop renderer in headless Chromium, without Electron main, IPC or a GPU. It does
not measure the phone. Use it to compare revisions on one computer. `scripts/agent-switch-perf-e2e.ts` still
needs a running development app, and it did not change.

The bridge replaces the physical network. These results exclude Signal, ICE, TURN,
packet loss, rendering and live server load. Five public HTTPS requests per service
from the Linux runner gave median times to first byte of 631 ms for the account
service root (200), 564 ms for the app redirect (302), and 598 ms for the Signal
root (404). The last path is not a WebSocket handshake. No signed-in device log was
available. The Contabo SSH alias did not resolve. No production outage rate can be
inferred from these checks.
