# Local access for Bot OS

Bot OS is a separate program that keeps bots in sync between
apps. **Settings > General > Let Bot OS on this computer manage my bots** lets it manage the bots of
this app. The switch is off by default.

While the switch is on, every program that runs as the same OS user can use this access, not only
Bot OS. It works with an account and with no account. The access is that of an administrator, but only
for the [requests](#requests) below. A program that can write the instructions of a bot decides what
the bot does the next time it works, with the tools that the bot has. Turn the switch on only when you
trust the programs that you run.

**Your own bots are such programs too.** A bot that can read the token can manage every bot of this app,
also a bot with more access than it has itself. A bot with **Full access** can always read the token.
[Bots with Workspace only access](#bots-with-workspace-only-access) says which of the others can.

For a script that sends messages or runs routines, use [local scripts](automation.md) instead. That
access has its own switch for each agent, its own token and its own routes.

## The switch

Only the desktop app on this computer can read or change the switch. The Settings row does not show
for a joined server and in the web client, and no Team API route has the switch: a remote member must
not open or close a door for local programs. A headless host never starts this listener.

The row says when the switch is on but nothing listens, for example because the folder below is a
link. Turn the switch off and on to try again.

When the switch goes off, and when Pokebots quits, no new request starts, and each open connection is
closed. A request that already runs gets up to 5 seconds to end. A route cannot be stopped in the
middle of its work, so work that takes longer than that ends by itself, and the log has a warning. An example is
the import of a large archive.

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

## Bots with Workspace only access

**Workspace only** limits what a bot writes. Its reads and its network stay open, so a bot could read
the token and use this access. Pokebots therefore denies reads of `<userData>/local-access/` where the
sandbox of the provider can do that:

| Provider | macOS | Linux | Windows |
| --- | --- | --- | --- |
| Claude | Denied | Denied | Workspace only does not run |
| ChatGPT (Codex) | **Not denied** | **Not denied** | **Not denied** |
| Each other provider, and custom agents | Denied | Workspace only does not run | Workspace only does not run |

- **Claude**: its sandbox denies the folder to Bash, and a deny rule closes it for the file tools.
- **ChatGPT**: the sandbox policy of Codex that Pokebots uses has writable folders and a network switch,
  and no denied reads. A ChatGPT bot can read the token with each access level.
- **Each other provider**: the process sandbox of macOS denies the folder to the provider and to each
  program that it starts.

The denied read is a limit of the sandbox, not of the bot. These ways stay open also for a bot in a
"Denied" cell:

- An MCP server of a Claude bot runs outside the Claude sandbox.
- The bot can ask a bot with Full access, or a program outside its sandbox, to read the token.

So keep the switch off when a bot works with content that you do not trust.

## Checks

Each request passes these checks in this order. A request that fails one does not reach the bots.

| Check | Answer |
| --- | --- |
| The remote address is loopback | 403 |
| `Host` is exactly `127.0.0.1:<port>`. `localhost` is refused | 403 |
| No `Origin` header, so no web page can use the listener | 403 |
| `Authorization: Bearer <token>` | 401 |
| The method and the path are in the list below. The path must be in its plain form: a path with `..`, `.`, `//` or a backslash, and a target with a fragment, are refused | 404 |
| The body follows the limits in the list below | 400 |

There are no CORS headers, and a WebSocket upgrade is refused.

The listener is separate from the Team API, because the requests of remote members also reach the Team
API from `127.0.0.1`. The token works on this listener only. The Team API, the WebRTC gateway and the
WebSocket refuse it. The caller is not a stored member: it takes no seat, and no member list shows it.
The records of what it did, such as the events and receipts of an import, can have its ID,
`local-access`. The ID is a label there. It gives no access.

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
| `POST /v1/agent-import/stage`, `/apply` | Agents only: `channelKeys` must be an empty list, or it is a 400. See [Imports](#imports) |
| `POST /v1/admin/agents/instructions`, `/save` | |
| `POST /v1/admin/skills/list`, `/uninstall` | |
| `POST /v1/workspace-directory` | Only folders in the workspace of the agent |
| `GET /v1/workspace-files` | Only files in the workspace of the agent, also for an agent with Full access. A link that leaves the workspace is a 404 |

`serverId` is `local-` and a random UUID. It is made when the switch goes on for the first time. It
stays the same after a restart, after a sign-in or sign-out, and when the switch goes off and on. Each
profile has its own.

An ID with a character that a URL must escape is not allowed, so there is one spelling of each path.

### Imports

An import can make new agents. For each one it can set the name, title, description and avatar, write
memories, put files in the `imported/` folder of the new workspace, and make routines, which can be
active. An archive has no provider, model, permission or automation setting: a new agent gets the
defaults of this app for a new agent, and that includes its access level.

An import can also add new skills to the skill library of this app. It cannot change a skill that the
library already has: the new agent gets the skill of the library, and the answer has a warning. It
cannot make a channel.

## Tests

`src/main/local-access-server.test.ts` checks the listener, the list of requests and the denied reads.
CI runs it. `bun scripts/local-access-e2e.ts` checks the listener with the real routes over real HTTP.
Run that one by hand. The sandboxes themselves have checks to run by hand too:
`bun scripts/filesystem-smoke.ts --workspace-only --provider claude`, and on macOS
`bun scripts/pi-workspace-only-smoke.ts`.
