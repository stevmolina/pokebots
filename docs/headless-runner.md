# Run a thread on another server

The home keeps the agent, messages, settings and tools. A runner starts the provider for a chat or side thread. The runner needs its own sign-in for each provider it offers (Claude, Codex, Muse, Grok or Antigravity). For Gemini, install Antigravity, set `OPENBOT_ANTIGRAVITY_PATH` to the absolute path of `agy` in the service environment, sign in as the runner user, then restart the idle runner. A sign-in on the home does not sign in a runner. Only pair machines that you control. The provider can read files and run commands as the runner user.

The runner keeps active sessions for up to 90 seconds after the last confirmed contact if the connection fails. It sends queued output in order when it reconnects. Revoking access or stopping the runner still ends its sessions. A request that lost its response can have reached the home, so the runner does not send it again.

## Connect the machines

Use an updated home with one enabled owner and no other enabled members. The owner must manage the agent. Only full-access agents can run elsewhere. Existing desktop runners can continue to use v1.

On an updated Linux server with Bun on the service user's path, use `openbot runner`. For a source installation, replace `openbot runner` with `bun run runner` at the root of a checkout with the locked dependencies installed. The runner needs no desktop session.

Run the owner commands as the home service user. If the home uses a custom data directory, pass `--user-data-dir` with that directory to each owner command. This includes a home with a separate Pokebots profile.

1. Make the home Team API reachable from the runner. The API listens on loopback. Use a private HTTPS reverse proxy that forwards the four runner routes under `/v1/runner/` and allows long polls of 25 seconds. You can also use an SSH tunnel to the loopback port and point the runner at the local end of the tunnel. Plain HTTP is allowed only on loopback. The account and Signal URLs cannot serve as the home URL.
2. On the home, issue a code. It expires in 15 minutes by default. Keep the code private.

   ```sh
   openbot runner owner issue
   ```

3. On the runner, supply the code at the prompt. For automation, use standard input or `--code-file` with a private file. The runner saves its token in its own data directory. Use the same user and directory when you start it again.

   ```sh
   openbot runner join https://home.example.org --name Workshop
   openbot runner run
   ```

4. Open **Run on** in a chat or thread. Select Workshop while the thread is idle. Select the home to move it back. The normal git and history handoff rules apply. Files on a disconnected machine stay there.

## Start with systemd

Use a user service with `ExecStart=/usr/local/bin/openbot runner run`. For a source installation, set the checkout as `WorkingDirectory` and use the absolute path of Bun followed by `scripts/openbot-runner.ts run`. Include Bun, the provider commands and git in the service's `PATH`. Use the same home directory as the account that ran `join`. Set `Restart=on-failure`. Keep codes and tokens out of the service file. The runner initiates the connection and needs no inbound port.

## Remove a runner

List the paired machines on the home. Revoke the machine by its id. This invalidates its token even when the runner is offline. On the runner, stop the service and use `leave` to forget the saved connection.

```sh
openbot runner owner list
openbot runner owner revoke <runner-id>
openbot runner leave https://home.example.org
```

Revocation blocks the old machine id. To pair that computer again, issue a new code and use a new private directory with `--dir` for both `join` and `run`. Keep the old directory if you need its work files. Stop the service before changing its connection.

## Use tools on the home

Pairing uses `strict` by default. Existing v1 desktop runners also use strict mode. Claude and Codex on those machines have no access to the agent's MCP servers through the home.

For a server that you own and trust, issue the code with `openbot runner owner issue --trust owner-server`. The person who has that code can pair a machine with this permission. Keep the code private.

On that machine, Claude and Codex can use `tool_search`, `tool_describe` and `tool_call` for MCP tools that the agent can use. The home checks the session and the agent's access. It applies the normal approval rules and runs the tool. A tool can read or change data. The runner receives descriptions and results, including any private content that the tool returns. The home keeps the server configuration and credentials.

To end access, revoke the runner. A trust change needs a new pairing.

## Choose a machine

Open **Run on** to compare the home and the online machines. An updated runner reports whether Claude and Codex are installed and signed in. The GitHub check runs `git ls-remote` on a public repository. It checks connectivity. It does not check write access to your project. A v1 desktop can still run a thread without reporting this information.

CPU use is an average of samples from the last three minutes. The menu also shows available memory, free disk space and the number of active turns.

There is no default limit on the number of threads or turns. CPU, memory and disk decide. A machine is under pressure when CPU use is 90% or more, available memory is below 1 GiB or free disk space is below 1 GiB. It recovers when CPU use is below 85% and both values are at least 1.25 GiB. A missing or old reading is not pressure.

To set your own limit on a runner, set `POKEBOTS_RUNNER_MAX_THREADS` to a positive integer in the runner service environment and restart the runner. At this limit, the runner starts no more turns. Older runners have a limit of four.

An Auto chat starts on the machine with the most room. The home wins a tie. A machine without a complete reading comes last. For 60 seconds after a turn starts, the home counts 300 MiB of memory and 5 CPU points for it, because the readings lag. After a restart, the home waits up to 60 seconds for its first reading. If each usable machine is under pressure, the message waits. On a server, the memory guard decides whether the home can start a turn.

Under pressure, a runner can close sessions that did nothing for one minute. The next turn opens the session again.

A machine under pressure can suggest a quieter one. Wait for the current turn to finish, then open the machine menu and select the suggestion to move. On desktop and web, an amber dot on the machine icon marks it. A thread that already runs on a machine does not move automatically.

If the selected runner goes offline, you can cancel the send or move the thread home and send there. A disconnected runner cannot push files. Its local work stays on that machine.

## Explain an Auto decision

On the authority, pipe the server log to `openbot runner explain`. With a source
checkout, use `bun scripts/openbot-runner.ts explain < server.log`. The command
reads standard input locally. It shows the time, provider, scores and exclusions.
A lower score means less pressure. Home wins a tie. Runner numbers refer to the
positions in the authorized machine list at that time, in name order after Home.
Do not share the original log. Old logs without placement records have no scores.
