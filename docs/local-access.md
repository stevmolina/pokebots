# Local access for Bot OS

Bot OS is a separate program that keeps bots in sync between
apps. **Settings > General > Let Bot OS on this computer manage my bots** lets it manage the bots of
this app. The switch is off by default.

While the switch is on, every program that runs as the same OS user can use this access, not only
Bot OS. It works with an account and with no account. The access is that of an administrator, but only
for the [requests](#requests) below. A program that can write the instructions of a bot decides what
the bot does the next time it works, with the tools that the bot has. Turn the switch on only when you
trust the programs that you run.

For a script that sends messages or runs routines, use [local scripts](automation.md) instead. That
access has its own switch for each agent, its own token and its own routes.

## The switch

Only the desktop app on this computer can read or change the switch. The Settings row does not show
for a joined server and in the web client, and no Team API route has the switch: a remote member must
not open or close a door for local programs. A headless host never starts this listener.

The row says when the switch is on but nothing listens, for example because the folder below is a
link. Turn the switch off and on to try again.

## Files

While the switch is on, Pokebots listens on `127.0.0.1` on a free port. It writes these files in
`<userData>/local-access/`, the token first:

| File | Contents |
| --- | --- |
| `token` | The bearer token, 43 characters |
| `url` | `http://127.0.0.1:<port>` |

Neither file ends with a newline. The folder is `0700` and the files are `0600`. On Windows, the
access list of the user profile protects them. `<userData>` is the application data folder:
[local scripts](automation.md#files) has its location. A build that has its own data folder uses the name
`Pokebots` there and not `OpenBot`.

Pokebots makes a new token and a new port at each start, so read both files again when a request fails.
It deletes both files when the switch goes off and when it quits. After a crash, the next start deletes
them first. Pokebots does not follow a link in the place of the folder or of a file.

`<userData>/pokebots-local-access-v1.json` keeps the switch and the server ID. It holds no token.

## Checks

Each request passes these checks in this order. A request that fails one does not reach the bots.

| Check | Answer |
| --- | --- |
| The remote address is loopback | 403 |
| `Host` is exactly `127.0.0.1:<port>`. `localhost` is refused | 403 |
| No `Origin` header, so no web page can use the listener | 403 |
| `Authorization: Bearer <token>` | 401 |
| The method and the path are in the list below | 404 |

There are no CORS headers, and a WebSocket upgrade is refused.

The listener is separate from the Team API, because the requests of remote members also reach the Team
API from `127.0.0.1`. The token works on this listener only. The Team API, the WebRTC gateway and the
WebSocket refuse it. The caller is not a stored member: it takes no seat, and no member list shows it.

## Requests

An allowed request has the headers, body, limits and answer of the same Team API request. Send
`OpenBot-Protocol-Version`, `OpenBot-App-Version` and `OpenBot-Capabilities`, as each Team API client does.
`/v1/identity` and `/v1/compatibility` do not need them.

| Request | Limits here |
| --- | --- |
| `GET /v1/compatibility` | Also has the capability `local-access-v1` |
| `GET /v1/identity` | `{ "serverId", "serverName", "local": true }`, with no public key |
| `GET /v1/agents` | |
| `PATCH /v1/agents/:id` | Only `name` and `description`. Another field is a 400 |
| `GET`, `POST /v1/agents/:id/memories` | |
| `PATCH`, `DELETE /v1/agents/:id/memories/:memoryId` | |
| `GET`, `POST /v1/agents/:id/routines` | |
| `PATCH`, `DELETE /v1/agents/:id/routines/:routineId` | |
| `POST /v1/routines-once/list`, `/create`, `/update` | Only routines of an agent, not of a channel |
| `GET /v1/agents/:id/conversation-page` | |
| `POST /v1/agent-import/stage`, `/apply` | |
| `POST /v1/admin/agents/instructions`, `/save` | |
| `POST /v1/admin/skills/list`, `/uninstall` | |
| `POST /v1/workspace-directory` | |
| `GET /v1/workspace-files` | Reads the files that an administrator can read |

`serverId` is `local-` and a random UUID. It is made when the switch goes on for the first time. It
stays the same after a restart, after a sign-in or sign-out, and when the switch goes off and on. Each
profile has its own.

An ID with a character that a URL must escape is not allowed, so there is one spelling of each path.

`scripts/local-access-e2e.ts` checks all of this over real HTTP.
