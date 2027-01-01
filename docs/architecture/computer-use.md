# Computer Use and remote desktop

## Computer Use

Computer Use is `cua-driver`, a third-party MIT binary, and Pokebots owns how it runs.
`cua-driver-runtime.ts` in the main process starts one long-lived `serve` daemon and holds it; each
provider CLI spawns its own short-lived `cua-driver mcp --socket` proxy against that daemon. All
screen capture, accessibility reads, and input posting happen inside the daemon, so the proxy's own
identity does not matter.

The daemon is spawned directly, and never through `open(1)` or `NSWorkspace`. macOS finds the
responsible process by walking up the launch chain, so a direct spawn puts Pokebots at the top of it
and the user grants Screen Recording and Accessibility to Pokebots rather than to somebody else's
helper. `CUA_DRIVER_EMBEDDED=1` tells the driver to stay on that path instead of relaunching itself
as its own application. Anything that launches the daemon another way breaks the attribution, which
is the reason the earlier Codex helper was replaced.

Startup calls `warmUp()`, which reads the state once and keeps the daemon only when both grants are
there. A user who granted them keeps the tools after a restart, and a remote request or a scheduled
task — neither of which opens a window — reaches them too. A user who granted nothing keeps no
process, and no prompt is raised either way: only using the driver asks for a grant. Every other
start is lazy, on a state read from the panel.

The control socket lives in the private per-user runtime directory, mode `0o700`, not in `/tmp`:
whoever reaches it can drive the whole desktop. It cannot live under `userData`, because
`sockaddr_un.sun_path` holds 104 bytes on macOS and an isolated development profile spends most of
them on the worktree hash. Windows uses a named pipe, which has no such limit; its name is random,
because Windows lets a second process add an instance to a name it can guess, and it is kept in the
profile so that it is random once rather than once per launch. The endpoint has to hold still: it
reaches each proxy as an argument, and the arguments are folded into the stored Codex tool
fingerprint, so a name that moves at each launch replaces every session after a restart. The command
has to hold still for the same reason: the packaged Linux build is an AppImage, whose resources are
mounted somewhere else at each launch, so there the proxies are given a link below the profile that
the runtime points at this run's driver.

One MCP entry reaches every provider. `CuaDriverRuntime.mcpServerConfig()` returns a config only
while the daemon runs, and `AgentService.enabledMcpServers()` appends it, which is the one function
Codex, Claude, and ACP all read. Two properties keep it there: the name is not in
`RESERVED_MCP_SERVER_NAMES`, which is a drop filter rather than a marker, and `workingDirectory`
stays empty, because ACP has no field for one, so an entry with one would vanish for ACP providers
with no error. Codex staleness needs no separate signal, because
`toolFingerprint` already folds the MCP entries and a changed fingerprint forces a replacement
session. `onMcpServerChanged` is what refreshes the agent runtimes, which deactivates every
stored provider session: the next turn starts a new one, which keeps the public thread and loses
what the provider held privately. So it reports two moments only — the entry appearing on a start a
user asked for, and the daemon dying under Pokebots. It is quiet for a grant given while the daemon
serves, which changes the state and not the tool set; for the startup warm-up, which settles the
entry the stored sessions already had; and for the stop at teardown, which happens at order 55,
before the agent service at 110, and would otherwise deactivate on every quit the sessions the next
run is meant to resume.

`capabilities.computerUse` is pushed by main from the daemon's own permission answer. It is no
longer probed from Codex `plugin/list`, which is why the capability now reports the same state for
every provider.

The driver is packaged, not downloaded on demand, so it is pinned in `native-runtime.lock.json` like
the other native runtimes rather than managed like a provider CLI. The pinned file list is an
allowlist: `scripts/install-cua-driver.ts` copies only the named paths and checks each digest, so an
upstream layout change fails the build instead of shipping a surprise file. Each installer carries
only its own target. On macOS `mac.signIgnore` keeps the vendor's Developer ID signature, because
re-signing under Pokebots's inherited entitlements would drop the Automation entitlement the driver
needs. A packaged build reads the copy under `resources/cua-driver` and nothing else, because the release
is pinned and signed against that build and an environment variable must not decide which program
drives the user's desktop; a release without the binary reports no driver. In a checkout
`resolveCuaDriver` also reads an override, an install directory and `PATH`, so a developer can point
`OPENBOT_CUA_DRIVER_PATH` at another build.

### Turns between agents and threads

Every agent with Computer Use on, and every thread of it (its own chat, each task and each routine
thread), can use the desktop. They share one screen, one keyboard and one pointer, and the daemon
takes no turns: two conversations that type at the same time can send keys into each other's
window. So Pokebots takes the turns, in the tap, before a request reaches the daemon. The design is
borrowed from agent-desktop: each actor has a stable id and its own cursor, and actions take turns
on one interaction lease.

```mermaid
flowchart LR
  A[Agent thread] -->|cua-driver mcp proxy| B[Its own tap address]
  B --> C[ComputerUseCoordinator]
  C -->|lease and app claim| D[cua-driver daemon]
  C -->|refused: tool error| A
```

- **One address for each conversation.** `McpServerSource` takes an audience: the agent and the
  public thread. `ThreadLifecycle` passes it for Codex, and sends `openbotThreadId` beside
  `openbotAgentId` to Claude, ACP, Pi and Muse, which read the servers themselves; ACP keeps it on a
  released session, so a reopen gets the same address. Only a conversation with Computer Use on has
  an audience, so no address is made for one that gets no entry. The gateway asks
  main for the Computer Use entry of that audience, and the runtime gives its proxy the socket
  `a-<key>.sock` beside the shared tap socket (a pipe name with the key on Windows). The key is the
  first 16 hex digits of a SHA-256 of the agent and thread ids, so it is the same in every run: the
  arguments are in the Codex tool fingerprint. Each Codex session is replaced once after the update
  that brings this. The tap binds the socket before the entry is returned, because binding is
  synchronous in Node, and binds every one again when the daemon restarts. A start removes the
  sockets that a crashed run left. A reader that names no conversation, such as the permission panel,
  gets the shared address and is one actor. The remote client of `remote-computer-use-v1` is one
  more actor, because the released protocol names no agent.
- **Who sent a request.** The proxy opens one connection for each request, so a connection is one
  request and its actor is the address it came in on. The address is not authentication: every agent
  runs as the same user and can reach every socket. The turns keep honest agents apart.
- **The action lease.** A tool that sends input (`click`, `type_text`, `hotkey`, `drag`,
  `launch_app`, the `browser_*` and `page` actions, a tool that a later driver adds) takes the one
  lease before the tap forwards it, and gives it back when the daemon's answer line ends or the
  connection closes. Waiters are served first in, first out. A request waits at most 30 seconds for
  the lease and then gets a tool error. An action holds the lease at most 30 seconds, so a daemon that
  does not answer cannot stop every agent. Reads (`get_window_state`, `list_windows`, screenshots,
  `zoom`) and the driver's own session, cursor and settings tools take no lease.
- **The app claim.** The first actor that sends input to an application (the `pid` of the request)
  holds a claim on it. A click or scroll from another actor there waits up to 15 seconds for the
  claim to end, then gets the tool error "<app> is in use by <agent> (<thread>). Try again later or
  use another app." A request that takes keyboard focus (`type_text`, `press_key`, `hotkey`,
  `set_value`, `bring_to_front`) gets the same error at once. A claim ends when the holder's turn
  ends (`turn-completed`, a stopped or failed turn included), and after 60 seconds with no action
  from the holder. `AgentService` reports the turns of every thread through `observeTurn`, before
  the tasks, channels and messaging threads take their own events, which the `event` listeners never
  see. The app name comes from the daemon's `list_windows`; the agent name and the
  thread title come from the agent service. The text is `error.computerUse.appInUse`, sent with
  `sourceText`. The refusal has no `structuredContent`, because a client checks that against the
  tool's output schema.
- **The cursors.** The tap keeps the last point of each actor. The overlay draws one dart for each
  actor whose last point is at most 15 seconds old, in the agent's avatar colour, with the agent's
  name beside it. The rim still follows the last action of any actor.

The tap forwards each line unchanged and does not change an answer, except for the JSON copy of
`structuredContent` described above. `scripts/computer-use-coordination-e2e.ts` runs the tap and the
coordinator against a stand-in daemon at its socket and checks the order, the refusals and the
releases.

### The agent cursor

Pokebots draws the agent cursor in its own per-display overlays for every display layout. The
runtime starts `serve` with `--no-overlay`. The driver's overlay covers only the main display and
cannot follow a display connected after startup. Keeping cursor ownership in Pokebots lets the
highlight controller add, resize, and remove display overlays without restarting the daemon or
changing provider sessions. The tap removes the driver's own cursor tools (`set_agent_cursor_*`
and `get_agent_cursor_state`) from the tool list: with `--no-overlay` they change nothing on the
screen, and on macOS they refuse. `move_cursor` stays, because Pokebots draws its cursor at the
point of that call. A `click` or a `scroll` aimed at a window names a pixel of that window's last
`get_window_state` screenshot, not a desktop point. The tap keeps the `screenshot_width` of each
window from that answer and saves it with the point when the click passes. The cursor goes to the
window's top-left corner plus the point times the window width divided by that screenshot width,
as the driver computes it. A click that Pokebots cannot place (no `window_id`, a point in a `zoom`
image, or no screenshot width yet) removes the cursor. A window that is not in `list_windows` gets
no cursor.
The driver tells agents to act through `run_steps`, which runs its steps inside the daemon, so the
tap reads the steps of that call in order, each as its own call. A step without a window gets the
window of the batch or of the last step that named one, as in the driver. A step that names its
window only by `app` or `window` title removes the cursor, because only the driver resolves it.
The driver skips the reads between the steps of a batch and does one read at the end. The tap keeps
the `screenshot_width` of that end read (`observation.state` in the answer) as of a direct read.

### Agent display on a server

A self-hosted server and the container start two Xvfb displays, and name the agent display in
`OPENBOT_AGENT_DISPLAY`. The agent display has a white root (Xvfb `-wr`), because remote desktop
shows a black root as if no video came. `xsetroot` gives it an arrow pointer, because the default
"×" of an empty display looks like an error, and `-noreset` keeps the arrow.

`scripts/hosting/openbot-desktop` starts Openbox on the agent display, with the configuration and
the flat light theme in `scripts/hosting/desktop/`. Before Openbox starts, `hsetroot` draws the
background: the dark color of the app (`#1a1a1a`) with the Pokebots logo (`desktop/openbot-logo.png`,
the lilac logo with a light name from `@pokebots/brand`) in the center, at each display size. Without
`hsetroot`, the white root stays, because a dark screen with no logo looks like no video.

Windows get title bars, and a click focuses and raises a window. A right-click on the empty screen or
on a title bar opens a menu: Terminal (`lxterminal`), Files (`pcmanfm`) and the open windows. A
maximized window thus does not hide the menu. Openbox takes only Alt+Tab, Alt+Shift+Tab and Alt+F4;
all other keys and mouse actions go to the window, so Computer Use input arrives as before. The
configuration has one desktop and no iconify action, so nothing moves the windows of an agent out of
view. The script starts Openbox again when it stops, and exits when the display stops or when
Openbox fails 5 times in a row. When the `openbox` package is missing, it does nothing, so a server
with the old package list keeps the bare display.

Programs from the menu run as the service user, as the agents do, so the Terminal item gives a shell
as that user. Remote control of a computer gives this control on a desktop host too, and only the
roles that the owner permits in Server settings › Remote desktop can use input on the display.
Openbox and the menu programs get the OOM value (500) and the nice value (10) of agent processes, so
a build in that terminal does not take memory or CPU from main. The menu labels are in the Openbox
configuration and are not translated.

A boat hosted server names its desktop `:0`, and Pokebots
runs on an Xvfb display. Electron keeps its own `DISPLAY`: the built-in browser draws its tabs in
the Pokebots window, and under Xvfb a hidden view gives no capture and no clicks, so Pokebots cannot
only hide its window. On Linux, `agent-display.ts` sets `DISPLAY` to the agent display for the
driver daemon, for Sunshine, and in `agentEnvironment` for every agent process. The driver and
Sunshine open the display that `DISPLAY` names, so a screenshot, an input event and the remote
desktop stream all use the agent display, and a program that an agent starts opens there. The
per-display overlays are Pokebots windows, so with an agent display they are not started: nothing
draws the agent cursor or the rim there. `capture_screen` and `list_capture_sources` use Electron's
`desktopCapturer`, which sees only the Pokebots display, so with an agent display they are not
available, and agents take screenshots with the driver.

`openbot.service` holds the Xvfb displays too, and a stop signals each process of the unit at the
same time. An Xvfb that stops first ends Pokebots before it closes its database. So the unit's
`ExecStop` runs `openbot-hosted-server --stop`: it sends `SIGTERM` to Pokebots only, whose PID the
script writes to `$XDG_RUNTIME_DIR/openbot.pid`, and waits for it. Then it waits at most 10 s for
the main process of the unit, so that `xvfb-run` completes its `xauth remove`. An `xauth` that the
stop signal ended left the `~/.Xauthority-c` lock, and each later start failed after 20 to 40 s.
The start also removes these lock files when no `xauth` of the user runs. The container does not
need this: tini signals only Pokebots.

Because the driver draws no cursor, its motion styles do not apply. The renderer plays the driver's
`adaptive` style itself (`agent-cursor-motion.ts`, a port of the driver's `trajectory.rs`): a Fitts
min-jerk glide, or a wide swoop for a move over 900 points. The tap does not delay a request, so the
cursor shows where an action went, from 180 ms to about 1.1 s after the driver acts.

Every copy Pokebots starts gets `CUA_DRIVER_RS_TELEMETRY_ENABLED=0` and
`CUA_DRIVER_RS_UPDATE_CHECK=0`. Pokebots ships the driver, so its vendor analytics are not something
a user chose, and Pokebots pins the version, so a release check could only offer an update Pokebots
would refuse.

### A member's own computer, for agents on a server

`remote-computer-use-v1` lets an agent on a server use Computer Use on the computer of the member who
owns that agent. The member turns it on in that computer's desktop app, per joined server, under
Settings > Computer Use. The switch is stored in `servers.json` of that computer
(`remoteComputerServerIds`) and starts off; leaving the server turns it off.

```mermaid
flowchart LR
  A[Agent CLI on the host] -->|MCP over loopback HTTP| B[RemoteComputerHost]
  B -->|remote-computer-call event| C[Member's desktop app]
  C -->|MCP stdio, through the tap| D[cua-driver daemon]
  C -->|POST reply| B
```

- **Desktop app** (`RemoteComputerClient`). Its driver connection has an address of its own, so its
  calls take turns with the local agents as one actor named "another agent (a joined server)". While the switch is on, the server is connected, the host
  advertises the capability and the local driver is `ready`, it posts `state` with `available: true`
  and the computer name, and repeats it every 30 seconds. Each `remote-computer-call` runs on one MCP
  connection of its own to the driver (a `cua-driver mcp` child through the tap), so Pokebots draws its
  agent cursor and rim for it as for a local turn. A call from a server whose switch is off is
  refused here as well. Tools that change the driver itself (settings, updates, extensions,
  recordings) are not offered. A screenshot gets `max_image_dimension` 1568 unless the agent names a
  size; the driver maps the coordinates back. An answer that is still over the reply limit is sent
  again as JPEG at the same size. The window shows "An agent on <server> is using this computer" with
  Stop, and a system notification says so when a server starts; Stop turns the switch off and aborts
  the running calls.
- **Host** (`RemoteComputerHost`). A computer is one session: the `state` route keys it by the
  session of the request, and a call goes only to the event connections of that session that took
  the capability. A reply settles a call only from the same member and session. The host offers the
  computer only on a server where that member is the only enabled member, to every agent the member
  manages. Agent access levels are not enough: another member could reach the computer by a message
  from one of their own agents, through a channel, or by reading a bearer from a provider process,
  because every agent on a host runs as the same operating system user. A computer that no agent may
  use is not kept. For each pair of computer and agent,
  `mcpServers()` returns one http entry, named `my_computer` (`_2` and up for a second computer of
  the member), whose path and bearer (an HMAC of a per-run secret) name the computer and the agent.
  Each request checks the bearer, that the computer is still there, and that the agent may still use
  it. `agentMcpServers` keeps for an agent only the entries made for it, and none for a hand-off that
  names no agent. A computer that sends no `state` for 90 seconds is forgotten. The last event socket
  of the session closing fails its waiting calls at once. A change in the entries refreshes the agent
  runtimes, like the local driver entry; a repeated state or a new computer name does not. The host
  refuses a tool request longer than the event allows (a 128-character name, 64 KiB of arguments),
  because the app would treat it as a malformed event and drop its connection.
  A call that the provider cancels, or whose request closes, stops waiting and frees its slot; the
  computer may still finish an action it already started, and its late answer is dropped. A bearer
  whose computer is gone gets an empty tool list and a tool error rather than 401, which an MCP
  client could take as a sign-in to start. The app answers every call, a failure included, and
  measures the answer in UTF-8 bytes against the 1 MiB body of an HTTPS host.

Anyone who controls the host can reach the computer while the switch is on, and so can text that
reaches the member's own agents, such as a linked chat or a webhook, as with local Computer Use. The
setting says so. The answer of a call travels to the host and, as a tool result, to that agent's
provider. The app refuses tools that change the driver itself by name; the boundary is the switch.

### Terminal and file copy on that computer

`remote-computer-terminal-v1` adds no route and no event. It widens what `remote-computer-use-v1`
carries, so it has its own capability: a host that advertises it also gives the agents tools that the
desktop app lists in its answer to `list-tools`. The app lists and runs them only for a server whose
second switch is on (`remoteTerminalServerIds` in `servers.json`, off by default, and removed when
the main switch goes off, on Stop, or when the server is left), only while the main switch,
the connection and the host's capability are all there, and only on macOS and Linux. It needs no Computer
Use grants: without them the app offers the computer for the terminal tools alone.

- **`openbot_run_command`** (answered by `RemoteComputerTerminal`, not the driver). Runs `$SHELL -l -c`
  as the user, in the home folder unless `cwd` is set, with a time limit (60 s, at most 170 s) and its
  own process group. The process gets a small environment (`HOME`, `USER`, `PATH`, `LANG` and a few
  more, `TERM=dumb`), never the app's environment, which can hold Pokebots's keys. The answer has the
  exit code, `stdout` and `stderr`; each stream keeps its first 20,000 and last 30,000 characters
  after control characters are removed, so the reply fits the host's 1 MiB body. At most four commands
  run at once.
  On macOS the shell is a child of this app, so macOS may apply this app's privacy grants (Files and
  Folders, Full Disk Access) to the command; this has not been checked.
- **`openbot_read_file_chunk`**. Up to 393,216 raw bytes of one file, as base64, with its size and
  modification time. Only a regular file of at most 2 GiB.
- **`openbot_fetch_file`** (made by `RemoteComputerHost`, only when the computer lists the chunk tool
  and the agent has a folder). Reads the chunks, three at a time, and writes a new file in the agent's
  `from-mac` folder inside its workspace. It never replaces a file (`wx`, then `name (2).ext`), takes
  only the base name of `file_name`, stops when the size or modification time changes mid-copy,
  deletes a partial file, and answers with the path, size and SHA-256.
- **Control.** Each call is one more call of the session of that server, so the sessions list shows it
  and Stop ends it: Stop aborts the running calls, which kills the command's process group, and turns
  both switches off. Turning only the second switch off aborts the running terminal calls and refuses
  the next one. A driver tool never takes the name of a terminal tool. The log line of a call carries
  the command with secrets redacted (`redactText`).
- **Who can use it.** The host rules of `remote-computer-use-v1` are unchanged: only a server where the
  member is the only enabled member, and only that member's agents, through `my_computer.<tool>`. A
  call that an Antigravity agent makes through `openbot.tool_call` takes the same entry and the same
  checks. Anyone who controls the host, or text that reaches those agents, can run commands as the
  user on that computer while the switch is on. The setting says so.

`scripts/remote-computer-terminal-e2e.ts` drives the host, the app client and the terminal together.

### Bot sessions on a member's own computer

`session-runner-v1` lets a bot on a joined server run the agent process of one session on the computer of the member
who owns that bot. The bot stays on its home server. The choice is per session and is made in the "Run on" menu (see
[Run on](agents.md#run-on)). This section is the runner side. The member turns it on in the desktop app, per
joined server, under Settings > Computer Use > "Let my bots on <server> run sessions on this computer". The
switch is stored in `servers.json` of that computer (`sessionRunnerServerIds`) and starts off. Leaving the server
turns it off.

```mermaid
flowchart LR
  A[Agent turn on the home] -->|session-runner-call event| B[SessionRunnerHost]
  B --> C[Member's desktop app]
  C -->|provider CLI, own sign-ins| D[Work folder of the session]
  C -->|POST out| B
```

- **Desktop app** (`SessionRunnerClient`, `src/main/session-runner-client.ts`). While the switch is on and the
  server is connected, it posts `state` with a runner id, the computer name and the providers it can start. It
  repeats `state` every 30 seconds. The app keeps a random UUID in the file `session-runner-id` of the app data
  folder. Each server gets a different runner id, made from that UUID and the server id with SHA-256. So the
  operator of one server cannot learn the id that another server uses. Each `session-runner-call` names a session key. `open` starts the provider CLI
  on this computer with this computer's own sign-ins. Enable this switch only for a server you trust to direct
  a provider with full access on this computer. Later calls send provider requests and answers. The app sends
  the replies, the provider's notifications and requests, redacted stderr lines and the end of the process to
  `out`. A call from a server whose switch is off is refused. When the connection closes, the app ends the
  provider processes for that server and keeps the switch on so the computer can reconnect.
- **History handoff.** When a session moves, the desktop can return rendered work steps for the provider
  thread it opened for that session. The home stores them with the history for the next turn. The desktop
  checks the provider thread ID against the open session before it reads the steps.
- **Work folder.** The provider runs in `~/Pokebots/Sessions/<server id>/<agent id>/<session>`, made with mode
  0700. Each part is limited to letters, digits, `_` and `-`, and ends with a short hash of the id, so two ids
  never share a folder. One server can run at most 16 sessions on a computer at the same time.
- **What a request may carry** (`src/backend/session-runner/runner-requests.ts`, applied on both ends). Only
  session methods run on a runner: start, resume, read and compact a thread, and start, steer and interrupt a turn.
  The home and the app both refuse other methods, such as the provider's sign-in, its configuration or its
  commands. In `thread/start` and `thread/resume`, the home removes every MCP server, every parameter with "mcp"
  in its name, the environment, the agent and thread ids, `workspaceOnly` and `excludedFolders`. Of the Codex
  configuration, only the tool, feature and prompt settings stay. MCP servers, environment variables, model
  providers, `notify` and the sandbox folders of the home stay on the home. So the runner never receives the keys
  of the home, and the home cannot send the runner's sign-in to another address. The home also does not read or
  write the Codex configuration file of the runner.
- **What the app changes in a request** (`src/main/session-runner-params.ts`). The app applies the same filter. It
  sets the working folder of each request and the writable roots to the work folder, turns Computer Use off, and
  replaces each file of the home with a short note. A request whose parameters are not an object is refused. The
  provider gets none of the computer's own MCP servers, its Claude Code setup or its claude.ai connectors.
- **Host** (`SessionRunnerHost`, `src/main/session-runner-host.ts`). The host offers a runner only for the agents
  that its member manages, and only while that member is the only enabled member of the server. This is the rule
  of `remote-computer-use-v1`. The host checks the rule again at each call. So when a second member joins, or the
  agent's access changes, the next call ends the session on the runner. A Workspace only agent never starts on a
  runner. A runner id belongs to the member who announced it first. Another member who
  announces the same id gets 409. Each call goes to the event connections of the session that sent `state`, and a
  message back is taken only from the same member and session. A server never sees a runner that is enabled only
  for another server, because each server has its own switch and its own `state`. The host keeps the runners it
  saw (id, member, name) in `session-runners-v1.json` in the app data folder, at most 64, so that an offline
  runner shows as offline after a restart. Whether a runner is online is kept in memory. A runner that sends no
  `state` for 90 seconds, or whose event connections close, goes offline: the waiting calls fail and the sessions
  on it end with a clear error.
- **Indicator and Stop.** While a session of a server runs on this computer, the foot of the sidebar shows a row with
  the server, "Running a chat here" and Stop (`ComputerActivity.tsx`), and the agent cursor and rim of Computer Use
  count it as a running turn. With the sidebar closed, an icon in the header has the same Stop in its menu. Stop ends the sessions of that server at once
  and turns its switch off. Settings shows the same Stop.
  When the first session of a server starts here, the desktop app also shows a system notification.

#### Moving the work of a session

`src/main/session-runner-work.ts` moves a work folder through git. It uses no shell and no prompt
(`GIT_TERMINAL_PROMPT=0`), and git may use only HTTPS and SSH. Fetch refuses an address with a query, a
fragment, a host that starts with `-`, or credentials. An SSH login name is allowed.

- **Save** (`work-push`). The folder must be the top of a git repository that has an `origin` remote. Each file
  in the folder that `.gitignore` does not exclude goes to that remote, also a file that git does not track yet. The app
  builds a commit from the folder with a temporary index, so the user's index, branch and files stay as they are. It
  pushes that commit to the branch `pokebots/session-<session>` of `origin`. It removes a user name or password
  from an HTTPS address and a password from an SSH address before it sends the address to the new machine.
  A folder that is not a repository answers `not-git`. A repository with no usable remote answers `no-remote`.
- **Fetch on a runner** (`work-fetch`). An empty or missing folder is cloned from that branch. A repository is
  fetched, and the branch is checked out only when the folder has no changes. A folder with files that git does not
  hold, or with changes, is not changed, and the answer is `failed`. The person then fetches the branch by hand.
- **Fetch on the home.** The home only fetches the branch into a branch of the same name in the agent's workspace.
  It does not check anything out, because the sessions of the agent share that workspace.

Both machines need their own git sign-in for the remote. Pokebots never sends git credentials between them.

## Remote desktop permission checks and live tests

`RemoteScreenGateway` owns setup checks and live-test session ownership. The optional
`remote-desktop-setup` Team API capability uses separate v4 adapter routes; released codecs remain unchanged.
Diagnostics contain host/account names and permission results and travel only to an authenticated member.
They do not include Sunshine credentials or screen content. The renderer opens macOS settings only through
fixed local IPC actions.

Sunshine checks its own macOS permissions and hosts the temporary native test panel. During a test, native
input is restricted to that panel and tagged for the test. The panel requires both the test tag and the
Sunshine process ID before recording a click or keyboard result. The gateway rejects additional sessions
and display switches during a test and closes the panel when its owning stream disconnects. It does not
interrupt another member's session to start a test.

Local tests use a temporary HTTP listener bound to `127.0.0.1`, without publishing the host or requiring an account. The same single-use viewer grant and cookie checks protect it. The gateway owns the listener and closes it with the test session; its lease expires after three minutes. Local test IPC can address only sessions created for this purpose.

A local video-only test can run without native diagnostics. Its viewer iframe is inert and excluded from keyboard focus; it does not start a native input test or report input success. Local loopback test cookies use HttpOnly, Secure and SameSite=None so the embedded viewer works across the app origin.

A paste in the viewer puts the member's text on the host's clipboard, and then presses the host's
paste keys. Moonlight sends Cmd+V or Ctrl+V as keys and cancels them, so the browser fires no paste
event and the host pastes its own clipboard. The gateway adds `openbot-paste.js` to Moonlight's
`stream.html`. The script keeps the member's paste key from Moonlight, reads the paste event, and
posts the text to `moonlight/openbot-clipboard`. Both routes are under `moonlight/` because the
released Team API adapters forward only that family of viewer routes. The same viewer cookie or
WebRTC session check protects them, and the clipboard route refuses a request from another site.
At the paste event, the script presses the host's paste modifier, Cmd for a macOS host or Ctrl for
other hosts, and releases the member's other held modifiers except Shift. A Win or Super key
released with no key between would open the host's Start menu or Activities. After the upload, the
script presses V. Text that the host
already has from an earlier paste is not sent again, so a copy made on the host stays on its
clipboard. A host with no clipboard writer serves neither route.

The same script watches the stream. Moonlight's viewer says "connected" when the video track
arrives, before a frame, and neither Moonlight Web nor Sunshine can lower the rate during a stream.
On a connection slower than the stream, each lost frame makes the streamer wait for a full frame,
which the connection loses again, so the picture stays black or frozen (#11271). The script counts
the frames that the browser decodes (`framesDecoded` of Moonlight's peer connection). Sunshine
sends at least half the frame rate, also for a still screen, so no frame for 20 s is a stall, or
60 s before the first frame, as the viewer's own stream check waits. The script judges only while
the page shows, a peer connection is up, and the browser reports video. It then reports `error`
with a text that says the connection is too slow, and `connected` again when frames come back.
When Moonlight already reported its own error, such as for a host that stopped, the script stays
quiet, so that text stays and the quality does not change. In the desktop app and the browser, a
stall also sets Moonlight's `bitrate` and `fps` to the phone app's Data saver values (3 Mbit/s,
30 fps) for the streams of that server in the next 24 hours, so Retry shows a picture. The key holds
the server ID, because one viewer origin shows all joined servers. The phone app keeps the quality
from its menu. The host serves this script also when it has no clipboard writer, but then without
the paste part.

On Linux, the gateway accepts only an X11 session (`DISPLAY` set, no `WAYLAND_DISPLAY`, and
`XDG_SESSION_TYPE` not `wayland`). Sunshine then runs with X11 capture and software encoding, and
sends input through XTest, so a hosted server under Xvfb needs no uinput device and no extra
capability. On a server with an agent display, Sunshine runs on that display (see
[Agent display on a server](#agent-display-on-a-server)). Linux has no permission checks: an X11 session is ready.

### Host controls

The host owner chooses in Server settings › Remote desktop which roles may start a session
(`owner`, `admins` or `members`; `members` by default) and whether the person at the computer must
allow each session. The section shows for the local server on every platform; the client setup
steps in it stay macOS only. `remote-control-policy-store.ts` keeps both settings in a JSON file in
userData, as the Private network setting does. The route checks the role on `sessions`, `setup`,
`test` and `display`: a new display restarts every open stream.

`remote-control-question.ts` asks with a sheet on the main window. A request is refused when
nobody allows it in 30 s, when a revoke or Stop all ends it, or when a client on a direct HTTP
connection drops it. A WebRTC client has no cancel frame, so its question stays until an answer or
the 30 s end. A released desktop client on direct HTTP stops waiting after 15 s. After Allow, the
runtime can take seconds to start; a revoke or Stop all in that time also refuses the request. A
host with no window refuses every session while the question is on. Both refusals are a 403 with a
localized message and no code: every released protocol rejects an error code it does not know.

The gateway's audit events show the sign: a notification at the first stream of a remote session,
and the tray item with the member's name and **Stop all remote control** while the session exists.
A session that a client leaves without a close stays until it is closed, revoked, or its team
session ends. A local test session does not count.

An extra server on the same computer (`local-server-child.ts`) runs its own gateway with its own
policy file and no question, tray or notification. Its members are not covered by the desktop's
settings.

### Remote desktop on the phone

The mobile app shows the host's own Moonlight Web viewer, as the desktop app does
(`apps/mobile/src/features/remote-desktop`). The viewer is code from the host, so it runs in a
plain `react-native-webview`, not in an Expo DOM component: the web view has no `onMessage`, loads
only its loopback address, and cannot call the app. The app calls the page with `injectJavaScript`.

- `modules/remote-viewer-proxy` is a native HTTP and WebSocket server on `127.0.0.1` (Swift and
  Kotlin). It answers 404 to a path without the session's random token and reads only HTTP and
  WebSocket frames. `viewer-proxy.ts` sends each request to the host as a Team API request, and
  rewrites `/v1/remote-screen` in HTML and JavaScript as `RemoteViewerProxy` does on desktop. It
  takes only the routes of its own session.
- The viewer's signaling socket goes over the peer's desktop channel. The hidden peer page
  (`remote-desktop-relay.ts`) relays it with the `remote-stream-v1` frames; the browser live view
  reads the same channel and leaves frames of other streams alone.
- The proxy reads the viewer's `viewer-state` reports on their way to the host, so the screen
  knows when the first frame arrives (the desktop's 60 s limit) and whether the video is direct or
  relayed. A failure report does not close the page: after a display change the host closes the
  stream socket with 4410, and the viewer loads again by itself. During a display change the screen
  says "Switching to <display>…" and keeps the old stream's end report. It shows that report, or a
  switch failure, only when the new stream shows no picture within 30 s.
- The app's page script sets Moonlight's `mlSettings` before the page starts: H.264, a stream no
  wider than 1920 px (Fast, 120 fps, 20 Mbit/s; Smooth, 60 fps, 10 Mbit/s) or 1280 px (Data saver,
  30 fps, 3 Mbit/s), and Moonlight's `mouseRelative` (Trackpad mode) or `pointAndDrag` touch mode.
  Sunshine on macOS captures no faster than the display, so Fast sends more frames only from a
  display of 120 Hz or more. The script also puts the app's background in place of Moonlight's blue
  page, which is a `body::before` layer, and hides Moonlight's stats overlay.
- Connection stats is a sheet. While it is open, the page posts Moonlight's stats once a second to
  `moonlight/openbot-phone-stats`. The proxy answers that one path itself and sends it to no host,
  so the page gets no other way to reach the app. Moonlight's WebRTC values named "…Ms" are running
  totals in seconds, so the sheet shows the time per frame from the change between two samples. Copy
  in the sheet's header copies the shown values and Moonlight's raw values.
  Pokebots's patch hides Moonlight's sidebar, so the app adds a key bar above the phone keyboard.
- Typing sends `keydown` and `keyup` of a US keyboard to the document, as the paste script does.
  Sunshine on macOS does not type text ("Unicode input not yet implemented for MacOS"), so only a
  character with no key goes through Moonlight's `sendText`, which Windows and Linux hosts type.
- Zoom is a transform of Moonlight's `.video-stream` element. That element is `position: fixed`, so
  a transform of a parent would move it out of view. Moonlight's page animates every transform for
  0.25 s, so the script turns off the video's transition: each pan step reads the video's place,
  and a place in mid-animation made the view drift. Moonlight maps a touch through the video's
  bounding box, so a touch lands where the finger is.
- Trackpad mode is Moonlight's `localCursor` touch mode: the finger moves the pointer as on a
  trackpad, and Moonlight sends the pointer's position, so the page knows it. While zoomed in, the
  view follows the pointer when the pointer moves near an edge or under the app's bars. A view that
  the fingers moved away from the pointer stays there until the pointer moves. Moonlight's own pointer drawing is hidden, because
  the computer's pointer is in the video. A pinch zooms and moves the view with the fingers; three
  fingers move the view. For a gesture that the view takes, the script calls Moonlight's
  `onTouchCancel`, so a finger that Moonlight saw first does not click. At any zoom, a two-finger
  drag scrolls the computer and a two-finger tap right-clicks.
- Before a session the phone asks for Face ID, Touch ID or the phone unlock. It ends the session
  when the app leaves the foreground, covers the screen in the app switcher, keeps the phone awake,
  and sets `FLAG_SECURE` on Android.

### Codex tool approvals

Codex saves an “Always allow” tool decision only when the MCP server is in a file-backed
configuration layer. A thread configuration alone does not satisfy this check. Before starting or
resuming a thread with Computer Use, Pokebots registers `computer_use` in the Codex user
configuration through `config/batchWrite`. The new entry contains only a placeholder command
(`openbot-mcp`) and `enabled = false`. The write uses the user layer's version, and an existing entry is left unchanged.
Pokebots does not save the driver socket, environment, or credentials in that entry.

The thread configuration enables the running driver and supplies its current command, arguments,
and environment. It also carries the saved per-tool settings, including `set_value.approval_mode`.
Saved tool settings are also in the session fingerprint. When an approval changes, the next turn
replaces a loaded provider session that holds the old policy.
An agent with Full access does not ask: Pokebots accepts each Computer Use tool consent once and
saves nothing, as it does for other MCP tools. A Workspace only or Ask first agent shows the card,
and Codex keeps "Always allow" per tool and per provider account.
When Computer Use is off for the agent or the driver is unavailable, the thread keeps the saved
entry disabled. A registration failure stops the thread with steps to repair the configuration or
turn off Computer Use. The application-access questions from the driver still use their existing
approval flow.

## Shiply devices

An eligible signed-in Pokebots member can start included [Shiply](https://devices.mcpbox.dev)
devices from a chat. A member can link their own Shiply account and use its devices instead.
The host holds the tokens and calls Shiply. Clients and agents never get one.

The account service checks the signed-in session or the joined member’s grant, which is tied to a
live session and the host’s machine credential. It uses the creation date of the account to wait
24 hours and applies request limits by account and source IP. It signs a proof valid for up to
60 seconds. The host exchanges that proof for a five-minute Shiply bearer and keeps it only in
memory. Shiply checks the account and scope for every operation and keeps the sessions and replays
separate by workspace. A local workspace follows the authenticated desktop sign-in. Signing out
and signing in again starts a separate workspace. A joined member uses the verified host ID.
The account allowance is shared across both paths. Saved included task references retain their
credential choice after the member links a personal account. Shiply still verifies task ownership.
Shared paid devices are off by default. Shiply supplies current
device availability, remaining starts and credit, reset times, and the session length limit.

- `src/main/shiply-link-store.ts`: one encrypted link for each member key, in its own file. The key is
  the member id of the Team session, or `local` on a computer without an account.
- `src/main/shiply-accounts.ts`: the device authorization flow and refresh. One refresh runs at a time
  for each link, and the new refresh token is saved before use. `invalid_grant` and `LINK_REVOKED`
  give the state `reconnect`. A network or server error gives `offline` and keeps the link.
- `src/main/shiply-included-account.ts`: one exchange per member and authentication context at a
  time. It keeps the token in memory and rejects a replaced context. It never uses an overridden
  Shiply origin.
- `src/main/shiply-service.ts`: each operation takes a member key and uses only that member’s access. A paid
  device waits as a request in memory for 30 minutes. Only `approve` with the shown highest cost
  books it, and the approval token stays in the process.
- `src/main/shiply-live.ts`: one event stream for each member who uses devices, with a slow poll while
  it is broken. `shiply-changed` carries no data and goes only to that member's connections.
- `src/main/shiply-host-bridge.ts`: offers the booted simulators of the Device pane, for the owner's
  link, only while the owner turns the offer on. It answers `busy` while a person drives a simulator.
- `src/backend/agent-devices/`: the `device_*` agent tools. They use the link of the person who asked.
  No tool approves. Stop of a turn, Delete history and thread deletion release the devices that the
  agent booked in that chat. The host does not remember these across a restart; Shiply ends an idle lease.

`OPENBOT_SHIPLY_URL` sets another origin for development (HTTPS, or HTTP on loopback).
Repeatable proof: `bun run test:shiply`.

## Native Agent Computer

`src/backend/agent-computer/agent-computer-api.ts` owns the Agent Computer REST adapter at
`https://computer.mcpbox.dev/api/v1`. It decodes responses with installed Effect 4 schemas,
uses abortable Node HTTP requests, and supports the API's 600-second bash limit.
`agent-computer-tools.ts` adds start, bash, screenshot, get_file, publish, stop, destroy and
list to every agent. Download paths must remain inside the workspace. Linked directories
and linked targets are refused. Downloads create a new file and do not overwrite a file.
Destroy uses an explicit approval even for Full access. Other permission rules stay intact.

`src/main/agent-computer-service.ts` owns one encrypted key per Pokebots host. A semaphore
serializes load, connect, test and disconnect, including validation requests and file writes.
An unsuccessful connect keeps the last saved key. Machines list never wakes a machine.
The API registers keys and human bearer links for redaction. Tools omit live-view and billing
links and retain the useful briefing. Coding jobs use the REST `CodingComputerPort` and keep
their existing runner, checkpoint, recovery, pause and stop behavior. They store no live link.
A timed-out or unsuccessful shell command fails the coding adapter.

The optional `agent-computer-v1` Team API routes require an owner or admin and the negotiated
capability. Old hosts hide the controls. Desktop IPC routes to the local service or joined host.
Host response decoders and preload response decoders have independent implementations.
`@pokebots/team-client/agent-computer` supplies the request port for web and mobile. Server
settings injects that port into the view. Machines drops old responses after access changes.
Mobile uses mounted screen state and does not cache bearer links in offline workspace data.

### Cloud agent requests and the live view card

The base developer instructions (`CLOUD_AGENT_RULE` in `src/backend/agent/developer-instructions.ts`)
say that cloud agent, cloud machine and cloud computer name the user's Agent Computer machine. Talk
about it starts nothing. When the user asks the agent to open it or to work on it, the agent calls
`computer_start` at once, with the context of the existing machine from `computer_list`, and does not
offer it first. The rule is in the instructions only while the server can start a machine: it has an
Agent Computer key, or the signed-in account gives a computer credential (`agentComputerConnected`).

After a successful start, `handleAgentComputerTool` calls `onStarted(machineId)`, and the tool router
posts a system card with the item type `computer-live-view:<machine id>`
(`packages/contracts/src/computer-live-view-events.ts`). The card holds no link. One card is posted for
each machine and turn. A channel thread or a Slack, Discord, Telegram or WhatsApp thread gets no card. A
card that cannot be posted does not fail `computer_start`: the agent still gets the machine id.

`onStarted` answers true only when the chat shows the card. The `computer_start` result then has
`live_view: "Open live view button in this chat"`; otherwise it says that this chat has no button and
that the user opens the live view from Machines or Server settings > Cloud computers. The rule tells the
agent to say where the live view is "as its live_view says", so an agent in a channel or a Slack thread
does not point to a button that is not there.

The machine of a turn can come from two Agent Computer accounts. When the person who sent the turn has a
Pokebots account credential, `#computerAccount` in the tool router starts the machine on that account;
otherwise the server's API key starts it. The key's machine list never has an account machine.

```mermaid
flowchart LR
  A["Agent calls computer_start"] --> R["Router posts card: computer-live-view:&lt;id&gt;"]
  R --> C["Person presses Open live view"]
  C --> H["Host: computerLiveViewUrl(person, id)"]
  H --> O["Client opens the https link; nothing is saved"]
```

`computerLiveViewUrl` (`src/main/computer-live-view.ts`) is the one lookup. It reads the key's machine
list only for an owner or admin, and the machine list of the person's own account with that person's
credential (`memberComputerCredential` in `application-services.ts`, the same credential that the tool
router uses). It answers the https link of the card's machine, or null. A list that fails is skipped; the
lookup fails only when no list had the machine and one list failed.

- Desktop on this computer: IPC `agentComputer.liveView` calls the lookup as the owner, with the
  signed-in account's credential.
- A joined server with `computer-live-view-v1`: IPC, the web client and mobile post
  `POST /v1/agent-computer/live-view` with `{ machineId }`. Any member may ask; the host decides with the
  member's role and account. The answer is `{ liveViewUrl }`, an https link or null.
- A joined server without the capability (in the support window): the client keeps the old path, the
  owner or admin machine list (`agent-computer-v1`) and `machineLiveViewUrl`.

`computerLiveViewOpener` in the renderer and `ChatComputerLiveViewCard` on mobile show the button when the
host has `computer-live-view-v1` (every person), or when the account may administer a host with
`agent-computer-v1`. Otherwise a member sees the card with a note and no button. When the answer is null,
the card says that the machine is gone or that another person's account started it. The desktop opens the
link with the shell, the web client in a tab that opens at the press, mobile with `Linking`. Main, the
preload and the shared port accept only https links and register each link for redaction. An older client
shows the card's English status text.

Repeatable proof: `bun scripts/computer-live-view-card-e2e.ts`, `bun scripts/agent-computer-e2e.ts`, `bun run test:team-api-routes`, and
`bun scripts/coding-jobs-controller-smoke.ts`. They write JSON reports under `.openbot-build/`.
The REST proof uses a local HTTP server and does not start a paid cloud machine. The Team API
CI job runs it before the route checks and uploads both reports.

### Human computer controls

Computers in the sidebar More menu opens the server's cloud computer screen. The shared
`AgentComputerPanel` receives data and actions from a platform adapter. The renderer and web
adapter use `AgentComputerPort`; native mobile uses the same port and native controls.
This is the pattern for future Rooms and Brain controls when their REST APIs are available.

Machine actions use the optional `computer-management-v1` capability and the admin-only
`POST /v1/admin/agent-computer/manage` route. The old `agent-computer-v1` codec stays frozen.
The host validates the action, calls the existing Effect API adapter, and keeps the key in its
existing encrypted store. Destroy needs explicit confirmation. A screenshot stays in screen
memory and is limited to 1 MiB to fit the joined-server frame; larger images fail safely.
Live view links are bearer credentials and remain registered for log redaction.

The API supplies size and pause deadlines, but no machine-to-agent assignment, running-since
time, or per-machine cost in the registry. The screen says that agent use is not reported.
A context is an account-wide label, not an agent identity. Standard and large sizes apply only
to new contexts; resuming a context preserves its size and files.
