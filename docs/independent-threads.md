# Independent threads on two private Linux servers

Use this opt-in mode only for two self-hosted servers that you own and administer.
Each server must have exactly one enabled member, its owner. Both servers need this
version, a working Codex CLI on the service user's PATH, local Codex sign-in and
`/usr/bin/flock`. Use a separate HTTPS origin for each listener. Do not put an
untrusted tenant or an unrelated site on either origin.

## Pair offline

1. On a private administration computer, use a new directory outside the repository.
   Use the local owner **member** ID of each server. The remaining arguments are full
   access Codex agent IDs on the first server. Use only agents whose instructions,
   skill text and memories are suitable for both computers.

   ```sh
   bun scripts/pair-independent-threads.ts NEW_DIR https://first.example MEMBER1 https://second.example MEMBER2 AGENT_ID
   ```

2. Keep the two separate `owner-login` files in your password manager. The script
   writes no keys to the terminal. Use secure file transfer to install only the
   corresponding `pair.json` on each server at `<userData>/independent/pair.json`.
   Give the service user sole access, directory mode 0700 and file mode 0600.
   The machine ID is permanent. Never clone the database to another running machine.
3. Forward each dedicated HTTPS origin to its own loopback port 7843. Preserve the
   Authorization header, disable caching and request logging, allow up to 48 MiB
   per request and restrict access to your private network. Start each self-hosted
   server with its usual service manager. A server without a pairing file at startup
   does not listen.
4. Sign in at each address with its own owner login. Bookmark both addresses.
   The browser keeps the login in memory. A new browser can sign in to the owner
   even when the first server is offline.

## Open a chat in Pokebots

For browser access, add `"webOrigins": ["https://app.example"]` to each private
`pair.json`. Replace the example with the exact web app origin, without a path or
trailing slash. The default list is empty. Allow only an app you control. The
desktop app uses its trusted main process. Each client needs the selected
server's separate login. Disconnect before switching servers.

In the original chat, choose **Run on**, open the publishing server and sign in.
Select **Move the current chat** and confirm. This makes a private copy of the
**whole agent workspace**, including files shared with other chats. Review it
first and stop external writers. The original stays on disk. Its send and
placement controls will refuse writes. There is no automatic conversion back to
a native chat. To change computers, open the independent chat and choose **Move
to**. Sign in to the new owner with its own login.

Use an idle, full-access Codex chat or user task with completed text only.
Remove pending work and runner placement first. Attachments, system or tool
content, restricted folders, worktrees, routine tasks and unsupported provider
settings cannot move. A refusal before the original locks leaves the chat
writable. If the original is already locked after an interruption, repeat the
move on the same publishing server. It will activate the saved copy once.
Only roles, message order and text move. Provider sessions, original timestamps
and native message IDs stay in the original database.

Open **Independent servers** in the sidebar or press Ctrl or Command + Shift + Y.
On web, add `?independent` to the app URL. On mobile, use **Add server** or open
`openbot://independent`. Enter the owner's address and login. This works without
the home workspace. Do not put credentials in a link. A cold client must know
the owner address. There is no automatic failover.

## Use and recovery

Select an agent and an owner. Open the other server and sign in there to start a
thread on it. Use the thread link to return directly to its owner. Each turn gives
the local Codex CLI the saved transcript and shared agent context. Each independent
thread has a private working directory. Ordinary chats, runners, MCP connections,
browser profiles and scheduled work keep their existing execution paths.

The publishing server watches the selected agents' name, model, instructions,
memories and workspace `.agents/skills/*/SKILL.md` files. It publishes only changes.
Edits in the independent client affect the shared profile on both peers. They do
not rewrite the native source agent. An authenticated owner can also POST JSON to
`/threads/edit` with `agentId`, `kind` (skill or memory), `key` and `value`.
Use null to delete a field. Each field has a counter for each writer. Concurrent
deletion wins over an edit. Otherwise the higher machine ID wins. Inspect up to
200 losing values with POST `/threads/conflicts`. The two servers exchange full
snapshots to catch up. The directory is a hint. It cannot grant execution rights.

Move only idle independent threads. A transfer checks all files before it locks
the source. It refuses links, special files, Git internals, known credential
patterns and unsupported names. Limits are 2,000 entries, 8 MiB per file,
30 MiB total file content, 20,000 history entries and 48 MiB encoded. Review
files first. Pattern checks cannot identify an arbitrary secret. Keep credentials
outside these workspaces. The old generation remains private for recovery.

If the connection breaks, use **Retry move** on the source with the same target.
The saved ticket and package survive restart. The destination writes a new
workspace before it commits the new ownership number. The source stays locked
even when the reply is lost. No timeout promotes a replica. A lost owner requires
manual recovery of its original disk. A stopped provider turn is marked interrupted
after the local workspace lock clears. Check its files before sending a new request.

To revoke the pairing, set `peer` to null by replacing the private file on both
machines. To revoke the owner login, replace `ownerHash` with the lowercase SHA-256
digest of a new random 32-byte base64url login. Removing the file denies both
kinds of access. Revocation does not erase previously transferred data or end an
already running provider command. Complete pending moves before retiring a peer.

## Check with synthetic data

Run `bun scripts/independent-threads-e2e.ts --video`. Set `BROWSER_EXECUTABLE` to
a Playwright-compatible Chromium executable if needed. The test starts only its
own loopback servers, uses a local provider fixture and writes proof under
`.openbot-build/independent-threads/`.

Use `bun scripts/independent-native-e2e.ts` for the native service, restart and
migration checks. Add `--ui` under Xvfb on Linux with Electron and Chromium for
the desktop and web fixtures. This bundles only the fixture and preload.
The output is in `.openbot-build/independent-native/`.

Run `bun scripts/independent-outage-two-machine-e2e.ts` for a loopback rehearsal.
Use `--remote` to let a parent process manage SSH. Use disposable profiles and
the same checkout and Bun executable path on both machines. Forward local
127.0.0.1 port 17844 to the second host's loopback port 17844 and reverse
forward 17843 to the first host's loopback port 17843. Never expose the ports.
On `start-peer`, privately copy only the indicated test folder to a new private
directory on the second host. Preserve permissions. In a clean environment
there, run `bun scripts/independent-threads-e2e.ts --serve ABSOLUTE_TEST_FOLDER`.
On `release-peer`, create a file named `release` in that remote folder. Keep the
peer running through catch-up and transfer back. Stop only that test process
when the controller exits. The controller writes a report under
`.openbot-build/independent-outage-two-machine/`. Never use a live pairing.
