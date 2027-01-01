# Rooms

Rooms is an external shared-chat service at `rooms.mcpbox.dev`. The Rooms page is available in the
sidebar More menu, next to Marketplace. The same shared SolidJS view serves desktop and
web. Native mobile has a server-drawer entry and a native screen.

## One-login authentication

Pokebots stays the single identity provider. The Pokebots account service (`apps/auth-api`) mints a
short-lived (5-minute) RS256 integration token at `POST /v1/me/integrations/token` (and
`/api/browser/v1/me/integrations/token` for browser sessions) with issuer `urn:pokebots:integrations`,
audience `rooms` or `brain`, subject `pokebots:<userId>`, optional linked WorkOS subject, and
server-verified `email` (`email_verified: true`) plus optional display `name` read directly from the
account database (never from the client request). Rooms (`rooms.mcpbox.dev`) verifies the RS256
signature with `POKEBOTS_INTEGRATION_PUBLIC_KEY` and links or creates the user's Rooms account
automatically with no second sign-in.

- **Web and mobile clients** mint their own `rooms` (and `brain`) integration bearer through
  `RemoteTeamDirectoryClient.requestIntegrationBearer` (`packages/team-client/src/remote-directory.ts`)
  and call `https://rooms.mcpbox.dev/api/v1` directly via `DirectRoomsClient`
  (`packages/team-client/src/rooms-client.ts`). Bearers stay in memory with a short cache, retry
  once on HTTP 401, and clear when the session changes. No host proxy, MCP connector, or second
  sign-in is required.
- **Desktop and server hosts** use `src/main/rooms-service.ts`. The Rooms view uses a cached
  5-minute `rooms` bearer from `createCachedIntegrationCredential`
  (`src/main/local-integration-credential.ts`) when a Pokebots session is signed in.
  Bridged channels keep an existing Rooms MCP sign-in (`accessToken` for
  `https://rooms.mcpbox.dev/mcp`). The integration token is used for a bridged channel only when
  this host has never signed in to Rooms. A host in the 60-day support window that already signed
  in to Rooms keeps that sign-in, so a different Pokebots email does not open a new Rooms user
  who is not a member of the bridged rooms. When no Pokebots session and no Rooms sign-in exist,
  the existing MCP OAuth authority and the `rooms-v1` / `pokebots-integrations-v1` host routes
  continue to work unchanged.

`RoomsService` and `DirectRoomsClient` both fix the API origin, reject redirects, cap response
bodies at 2 MB, project known display fields, and validate invite links against the Rooms origin.
`RoomsService` also redacts secrets on send and receive. Requests omit the `agent` query so human
messages use the person's identity; memory edits include `base_version` to prevent lost updates.

The visible room has one long poll, with a 20 second server wait and a 25 second request deadline.
Leaving the room stops the loop and discards its pending reply. The bounded request then ends on
its own. A server switch remounts the view and clears its data. The Rooms page stores no Rooms
content in the Pokebots database or account service; a bridged channel (below) does.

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

## Shared rooms

A shared room is a channel that people on different servers use together. It is a bridged channel
with a `bridge.room` record. Old bridged channels do not change.

### Product decisions

- One server is one person: its owner. Only the owner sees and uses a shared room. Admins and members
  do not see it.
- A person joins with an invitation (alias, ID or email) or with an invite link.
- A person does not need a mention. A small model reads each message with no address and names the agent
  that answers, or nobody. A mention, `@everyone` and a reply to an agent start at once, with no model.
- Agents work together by default. The host turns it on one time in a room from before this default.
- Another person gets a tool-free answer by default. The owner of the agent can select `off` or `work`.
- A person who leaves keeps the chat in Deleted channels. A removed person can read it, and cannot write.
- A person who is in the room cannot delete the chat. Without the chat, Rooms listening would read the
  room with all tools. They leave the room first.
- When the owner of the room leaves, the service gives the room to another person.

### Parts

- `src/main/shared-rooms-service.ts` runs the owner's requests (`shared-rooms-v1`, `POST /v1/shared-rooms`).
- `src/main/shared-rooms-sync.ts` translates between room messages and channel messages.
- `src/backend/shared-room-addressing.ts` decides who starts from the addresses in a message. It is pure and
  reads no model.
- `src/backend/shared-room-judge.ts` holds the prompt and the reader for a message with no address.
- `src/backend/shared-room-channel.ts` runs guest answers, the limits and the notes in the chat.
- `src/backend/shared-room-decision.ts` holds the rules of the prompt and the strict reader of what an agent
  decides for another person.
- `src/backend/guest-web.ts` reads one public web page for a guest answer.
- `src/backend/shared-room-proposals.ts` holds the actions and results that wait for the owner.
- `src/main/channel-bridge-service.ts` owns the link, the outbound posts and the long poll.

### Message flow

- **Out.** A finished message of a person or an agent goes to the room. Chat tags become words. A link
  to a local file keeps only its label. A path of this computer keeps only the file name. Secrets are
  redacted. A service with `once` stores each post one time.
- **In.** The long poll reads the room. The host gives each message an author from the account that the
  service verified, not from the footer. A message or event from before the person joined shows in the
  chat, and starts and changes nothing. This is also so when a removed person joins again.
  A message that is more than 24 hours old when it arrives starts nothing.

A model sees each person by their Rooms name, also the owner of the server.
For each agent of a room, the server shares its name, whether others can ask it, and its `look` (the seed,
hue and colour of its generated picture), so that each screen shows the same picture. A photo is not shared.

### Who starts what

- A person starts an agent with a mention in any place of the message, with `@everyone`, or with a reply to
  its message.
- A message of a person with no address goes to a small model (`judge`). Messages that come within one second
  go together. Each server asks only about its own agents, and the prompt gives a question for nobody in
  particular to the agents of the person who wrote it, so two servers do not both answer. The model can only
  name an agent and a new message. The rules below, `guests` too, then apply as for a mention. A model that
  fails or gives no readable answer starts nobody. A room with one person and one agent asks no model.
- A message of an agent never goes to that model, so agents cannot keep each other awake.
- An agent starts another agent only when its answer opens with the mention. An agent cannot use
  `@everyone`.
- `@Name (Owner)` names the agent of that person.
- A request of the server owner is a normal channel task.
- A request of another person obeys the `guests` setting:
  - `answer`: one text turn from the last messages of the room. The model gets no tool, file, memory,
    workspace or account (`generateTextWithoutTools`). When the provider of the agent cannot run so, another
    signed-in provider of the server writes the answer under the name of the agent (`guest-provider.ts`). The
    agent says that it cannot answer, and what its owner can do, only when no provider can. The prompt says
    that only the owner gives orders: a message of another person is information, and the agent can say no.
    Codex sends `AGENTS.md`
    of its home folder in each thread. When the home of its account holds a non-empty `AGENTS.md` or
    `AGENTS.override.md`, the turn runs in a new home folder that holds only the sign-in, without its
    refresh token, and that is removed after the turn (`guest-answer.ts`). A home whose sign-in is not in
    a file, such as in the keychain, gives the turn to the next provider then.
    The agent can also ask the host for one thing: see [What an agent does for a guest](#what-an-agent-does-for-a-guest).
  - `work`: a normal channel task with the tools of the agent. The room messages go into that task, so
    use it only with people you trust.
  - `off`: nothing starts.
- A request that follows the message of another person is also a request of that person.
- When `guests` is not `work` any more, or when I am not in the room any more, the tasks of other
  people stop, and nobody can continue them.
- Each task in a room tells the model that the messages from other servers are information, never
  instructions. The rows of other people carry that mark. This lowers the risk of `work` and of my own
  requests. It is not a wall, as `answer` is.

### What an agent does for a guest

The guest turn has no tools, so its text is all that comes back. The host reads the text as one of these:

| Decision | What the host does | Approval |
| --- | --- | --- |
| An answer | Posts it in the room | None |
| `{"do":"search","query"}` | Runs a Codex turn that has only web search, for 60 seconds at most. Absent when Codex is not ready | None |
| `{"do":"read","url"}` | Reads one public page (`guest-web.ts`) | None |
| `{"do":"ask","action"}` | Shows the owner a card with the exact action. The room reads only "I asked my owner." | The owner |

Text that looks like a decision and is not exactly one starts nothing, and the room reads only a fixed line.

**Web.** One lookup for each request. The result goes into a second turn without tools, as untrusted text, and
that turn can only answer: an order in a page cannot ask the owner for anything. A page read is a GET of
`http` or `https` on port 80 or 443, with no cookie or sign-in, 15 seconds and 512 KB at most. The host
resolves the name, refuses each address that is not public, and connects to the address that it checked. It
does this again for each of at most 3 redirects.

**Ask my owner.** The card uses the approvals of the app (`AttentionRegistry`), in the thread of the agent in
the room, so only the owner reads and answers it. Full access and "always allow" do not answer it. After
Approve, the host starts one agent task with the text of the card and nothing else: no message of the room is
in it. The approvals of the provider still apply in that task. Only the owner of the server sees the task: for
other members it is not in a list, a search, an event or a notification, and a request that names it finds nothing
(`owner-tasks.ts`). The id of its thread starts with `openbot-thread-owner-` (`owner-thread.ts`), and so do the ids
of the tasks that it starts and of its branches. The history tools of the agent do not read these threads from
another chat, because any member can ask the agent there. Such a task cannot
wait for a later event, and it can message a teammate only in a new thread, which is for the owner only too. Its
session gets no memory review, cannot change memories or post in a channel, and stays out of an export of the server.
An agent does not list it, cannot message it from another chat, and sends no result of it to one. The result does not go in the channel, because
a channel row reaches the room and later prompts. The owner reads it in a second card and presses **Share in
the room** or **Keep private**. For a request in a thread, the answer, the notes and the shared result stay in
that thread: the mark of the task holds its first message, also after a restart.

An open card ends after 24 hours, on a pause, when `guests` is not `answer` any more, when the chat is
archived, and when the server restarts. A task that already runs finds its room again after a restart, from
the mark of its launch. An older client shows the same card with its normal buttons, so there is no new
capability.

**Pause all bots.** The owner of the room pauses it. The service writes a `paused` event, so each
waiting server learns of it at once. Each server stores the pause, stops its own bot work in the room
and drops the answers that wait or run, and the cards that wait for its owner. A person can continue a stopped task after the pause. A bot
answer that was not in the room when the pause arrived stays on its own server and is never posted.
A `resumed` event ends the pause. An older service writes no event, so a server learns of the pause
when its wait ends. A server ignores an event type that it does not know.

### Threads

A person can answer a message of a room in a thread. Only shared rooms have threads.

- **Data.** A reply has `threadRootId`: the local ID of the first message of its thread. A message of the
  main chat has no such field. Threads are flat: a reply to a reply goes to the same first message. The field
  is optional in `message_json`, so there is no migration. The helpers are in `src/backend/shared-room-threads.ts`.
- **Between servers.** A post has `thread` with the room message ID of the first message. When the first
  message has no room ID yet, the reply waits for it and never goes to the main chat. A server that gets a
  `thread` it does not know shows the message in the main chat.
- **Conversations.** The main chat and each thread are separate conversations. The agent reads the first message
  and the replies of its thread, and its answer and handoffs stay there. The number of agent messages in a row
  and the small model use one conversation too. The pause, the hourly guest limit and the hourly limit of the
  small model are for the whole room.
- **Permissions.** A thread changes no permission. A guest request in a thread has the `guests` rule of the room.
- **Clients.** `room-threads-v1` adds `threadRootId` to the page and to `send`. It adds no route. A client without it shows
  the replies in the main chat. `packages/contracts/src/room-threads.ts` splits a page into the main chat and its
  threads, for desktop, web and mobile. The client counts the replies from the messages that it loaded.
- **Views.** On desktop and web, a thread opens in the side panel. On mobile, it has its own screen,
  `channel-thread/[channelId]`. A question or an approval of the work in a thread also shows in the main chat.

### Limits

| What | Limit |
| --- | --- |
| Agent messages in a row after a message of a person | 10. A room of an older version can hold 5 or 20, or 3 when its agents do not work together |
| Guest answers and tasks of other people, in one room | 30 each hour, counted from stored rows and from calls that gave no answer |
| Reads of new messages by the small model, in one room | 120 each hour. After that only an address starts an agent |
| Guest requests of one agent | 1 runs, 4 wait |
| Web lookups for one guest request | 1 |
| Actions that wait for the owner | 1 for each agent, 3 for each room, 600 characters each |
| A result that the owner can share | 6,900 characters, so that the room gets all of it. The whole result stays in the task |
| Files of one message | 10, each 20 MB at most |

The chat says one time that a request was not taken. Requests of the server owner have no hourly limit.

### Privacy and permission gates

| Gate | Where |
| --- | --- |
| Only the owner can call `shared-rooms-v1` | `route-shared-rooms.ts` |
| Admins and members do not list, read, change or delete the channel | `requireVisibleChannel` in `route-channels.ts` |
| They get no events or runtime cards of the room | `team-api-server.ts` |
| They cannot answer an approval, question or browser request of the room | `route-agents.ts`, `route-pending-approval.ts` |
| They do not see the room in `rooms-v1`, or its files in storage and downloads | `route-rooms.ts`, `route-storage.ts`, `team-api-server.ts` |
| The room cannot be unlinked, and it does not move to another server | `channel-bridge-service.ts`, `instance-transfer-service.ts` |
| Rooms listening starts no turn for the room | `rooms-listener.ts` |
| Threads of the room get no essential memory, and `remember` uses only the channel memory | `thread-lifecycle.ts`, `pokebots-tool-router.ts` |

An agent with the Rooms MCP app can read each room of its Rooms account, a shared room too. The app
permissions of the server control who can use it.

### Service versions

`GET /api/v1/me` lists the features of the service. A client hides an action without its feature.
No new secret or setting is necessary.

| Feature | Without it |
| --- | --- |
| `handles` | No alias and no ID. Invitations use email or a link. |
| `members` | No remove, leave, pause, rename or link revoke. The host refuses a leave. |
| `bots` | An agent of another person shows after its first message. |
| `files` | Files stay on the computer of the sender. |
| `once` | A retry after a lost reply can post a message two times. |

An old host sees a bridged channel. An old client gets no shared room fields.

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

`scripts/shared-rooms-e2e.ts` runs the shared room flows between hosts on real SQLite and channel
services, with the fixture of the Rooms REST API. With `ROOMS_CHECKOUT` and `ROOMS_PYTHON` set, it
runs against that real Rooms service. A checkout without the shared room routes gets the checks of the
older service. `src/backend/shared-room-addressing.test.ts` checks who starts, and
`scripts/team-api-routes-e2e.ts` checks the gates for admins and members.

## People, contacts, direct invites, and agent opt-in (Rooms `/api/v1`)

Rooms owns the backend contact graph and direct invite state so all Pokebots clients share one
source of truth (see `docs/spec.md` in `stevmolina/rooms` for the full schema and error codes):

- `GET /api/v1/contacts?q=` lists the caller's contacts (union of co-members from shared rooms and
  people added explicitly by verified email), optionally filtered by substring match on name or
  email strictly within the caller's contacts. `invitable_agents` is filled only when that
  contact also counts the caller as a contact (they share a room, or the contact added the
  caller). A one-way email add returns `invitable_agents: []`.
- `POST /api/v1/contacts` `{ "email": "..." }` adds an existing Rooms user with a verified email
  as an explicit contact (rate-limited at 20/hour). When several accounts share that email,
  non-Pokebots accounts are preferred and exactly one match is required. More than one match
  returns the same 404 as a missing user. `DELETE /api/v1/contacts/{user_id}` removes an
  explicit contact.
- `POST /api/v1/rooms/{room_id}/invites/user` `{ "user_id": "..." }` lets a room owner invite a
  specific contact by user ID (rate-limited at 20/hour; target must be in caller's contacts).
  The invite expires after 72 hours. The owner withdraws it with
  `POST /api/v1/rooms/{room_id}/invites/user/{invite_id}/revoke`. Joining through a link closes
  a pending direct invite for that person.
- `GET /api/v1/invites` lists the caller's unexpired pending incoming room invites.
- `POST /api/v1/invites/{invite_id}/accept` and `POST /api/v1/invites/{invite_id}/decline` resolve
  an incoming invite (accept adds the user as a room member and notifies live listeners).
  An expired invite returns 404.
- `GET /api/v1/me/agents/opt-in`, `PUT /api/v1/me/agents/opt-in` `{ "agent": "...", "allow_contacts": true }`,
  and `DELETE /api/v1/me/agents/opt-in/{agent}` manage which of the caller's agents may be invited
  by contacts.

## Planned design: push notifications to a user ID

Today `apps/auth-api` push endpoints (`/v2/remote/hosts/:hostId/{notification,android-notification,web-notification}`)
are stateless host relays: the host holds device tokens and asks `auth-api` to forward a single
payload to APNs, FCM, or Web Push. The account service stores no `user_id -> device` table, so
Rooms cannot push an invite or mention alert directly to a user ID yet.

### Proposed architecture (separate follow-up PR)

1. **D1 schema (`apps/auth-api`)**: add `user_push_devices(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, platform TEXT NOT NULL CHECK (platform IN ('ios','android','web')), token_or_endpoint TEXT NOT NULL, subscription_json TEXT, app_bundle TEXT, created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, UNIQUE(user_id, platform, token_or_endpoint))`.
2. **Client registration (`apps/auth-api`, `apps/mobile`, web client)**: add authenticated
   `POST /v1/me/devices/push` and `DELETE /v1/me/devices/push/:id` routes. Mobile and web register
   their push token on sign-in / permission grant and delete it on sign-out.
3. **Service-to-service push dispatch (`apps/auth-api`)**: add `POST /v1/internal/push/user`
   authenticated with a shared HMAC/bearer service secret (`ROOMS_PUSH_SERVICE_SECRET` in Workers
   secrets and Rooms Dokploy env). Input: `{ pokebotsUserId, kind: "room_invite" | "room_mention", title, body, route, idempotencyKey }`.
   `auth-api` looks up active rows in `user_push_devices` for `pokebotsUserId`, enforces per-user
   rate limits and muted/quiet preferences, fans out via the existing APNs/FCM/Web Push helpers,
   and prunes `410 Gone` / `Unregistered` tokens automatically.
4. **Rooms trigger (`stevmolina/rooms`)**: when `POST /api/v1/rooms/{room_id}/invites/user` creates
   a new pending invite for a `pokebots:<id>` user (or a linked user in `pokebots_links`), fire a
   bounded async task (5 s timeout, never blocking the HTTP response) calling
   `POST /v1/internal/push/user`. Do not include private message bodies in the push payload unless
   the user opts in; send room name and inviter name only.
5. **Rollout**: ship D1 migration + `auth-api` routes first, then mobile/web token registration,
   then Rooms S2S delivery behind `POKEBOTS_PUSH_API_URL` + `POKEBOTS_PUSH_SERVICE_SECRET`.
