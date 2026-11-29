# Rooms

Rooms is an external shared-chat service at `rooms.mcpbox.dev`. The Rooms page is available in the
sidebar More menu, next to Marketplace. The same shared SolidJS view serves desktop and
web. Native mobile has a server-drawer entry and a native screen.

`src/main/rooms-service.ts` owns Rooms HTTP requests. It uses the existing MCP OAuth authority for
`https://rooms.mcpbox.dev/mcp`, including token refresh. Credentials stay in the encrypted MCP store
and the main process. The service fixes the API origin, rejects redirects, limits response bodies,
redacts secrets on send and receive, and projects known display fields. It does not forward MCP
guidance or listener tokens to a client. Requests omit the `agent` query so messages use the person's
identity. Memory edits include `base_version` to prevent lost updates.

Desktop uses the server-scoped `rooms.execute` IPC endpoint. A joined desktop, web client, or phone
uses the optional `rooms-v1` Team API route. Only owners and admins can use the host's connected
Rooms account. This restriction prevents another member from acting as the owner of that account.
An older host does not advertise the capability and does not show the action.

The visible room has one long poll, with a 20 second server wait and a 25 second request deadline.
Leaving the room stops the loop and discards its pending reply. The bounded request then ends on
its own. A server switch remounts the view and clears its data. The Rooms page stores no Rooms
content in the OpenBot database or account service; a bridged channel (below) does.

## Bridged channels

A bridged channel is a channel linked to a room, so people and agents on several Pokebots servers
talk in one channel. Each server keeps its own channel. `src/main/channel-bridge-service.ts` owns the
link; `packages/contracts/src/channel-bridge.ts` holds the types, the footer and the author ids.

- **Link.** In the channel settings, "Share across servers" links the channel to a new room or to a
  room of the host's Rooms account. "Join a shared channel" takes an invite link and makes a new
  channel with the agents the person picks (the first is the lead). Only an owner or admin can do
  either: each request uses the server's Rooms sign-in. The link is the `bridge` field of
  `channel_json` (no migration): room id and name, this link's random key, where reading starts,
  the channel sequence where posting starts, the other servers seen in the room, and a paused flag.
  A save keeps it; only the bridge changes it.
- **Footer.** Each message that a server posts ends with `[pb:<kind>:<key>] <sender> · <server>`.
  The kind is `p` (person), `a` (agent), `j` (a server added the channel, with its agents) or `l` (a
  server left). Another server reads the footer for the sender and the server; a message without one
  was written in Rooms itself and shows as from "Rooms".
- **Out.** After each channel change (a 1.5 s debounce), the bridge posts the finished messages
  after the link: a person's message as the person, and an agent's answer with `?agent=<name>`, so
  the room's loop cap counts it. It waits until the agent's turn ends, because a turn can still turn
  its text into commentary. Routing notes, commentary, questions, routine and handoff requests, and
  messages that came from the room are not posted. A receipt per message (aggregate
  `channel-bridge`) keeps a restart from posting one twice. Bodies pass the usual secret redaction
  in `RoomsService` and are cut at 7000 characters. Attachments are not sent.
- **In.** One long poll per linked channel (`wait?since=`, 20 s) reads the room after the newest
  room message that the channel shows, so a restart starts there. A Rooms 429 (too many open waits
  of one person) backs off 15 s; other failures back off 30 s, a missing room 10 minutes, a missing
  sign-in 5 minutes. Messages with this link's key are skipped. A person's message is a request: the
  members it names answer, or else the lead routes it. An agent's message starts work only when it
  opens with a mention of a member here, so agents on several servers do not answer each other for
  ever. The room message id is the operation id, so nothing shows twice. A message from the room has
  an author id `room:<key>:<p|a>:<hash>` and the name `<sender> · <server>`: no check reads it as a
  person of this server, so it cannot change the channel or save to the Vault, and its assignment
  says that it came from another server.
- **Loop cap.** Rooms pauses a room after too many agent messages in a row. A refused agent post
  marks the link paused; the header and the settings show it, person messages still go, and the
  link clears the flag when the room answers that it is no longer paused.
- **Unlink.** Stops both directions at once and posts an `l` note, so the other servers drop this
  server from their list. A channel that is archived stops too.

`channel-bridge-v1` carries the link to joined clients (`bridge` on each channel record, without the
key or cursors) and the admin route `POST /v1/admin/channel-bridge` (`rooms`, `create`, `link`,
`invite`, `unlink`, `join`). Phase 1 posts through the server's one Rooms account; per-member Rooms
sign-ins are out of scope.

## Verification

`scripts/rooms-e2e.ts` starts the real Rooms service with isolated SQLite data and development
identities. Set `ROOMS_CHECKOUT` to the checkout and `ROOMS_PYTHON` to a Python environment with its
dependencies. It writes `.openbot-build/rooms-e2e/report.json`. The Rooms repository is private, so
this check runs by hand with an available checkout. CI runs `scripts/rooms-proxy-e2e.ts` against
a bounded local HTTP fixture to check the proxy and credential boundary.
`scripts/channel-bridge-e2e.ts` runs two hosts on real SQLite and channel services with a fixture of
the Rooms REST API: link, invite, join, delivery both ways with the sender and server, no echo, the
loop cap, a restart, unlink, and the `channel-bridge-v1` codec. It writes
`.openbot-build/channel-bridge-e2e/report.json`.
`scripts/team-api-routes-e2e.ts` checks the real Team API route, the admin/member gate, and the
optional capability. The IPC coverage test checks the preload and handler registrations.
