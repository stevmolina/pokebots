### Added

- Local scripts can now confirm that they woke an agent. The new wake command sends an event, tries again after a timeout or a restart, and tells you if the agent's turn started or only waits in the queue. Agents with Local scripts on now use it for their background jobs. On a joined server, the server must also be on this version.
- A routine run from a local script accepts an `idempotencyKey`. A script that sends the same event again gets the first run and does not start a second one.

### Fixed

- After a crash, a run from a local script continues only the request that the script named. Before, it could wake another open wait of the agent.
- An agent that listens to Rooms no longer loses messages when its turn cannot start. The server tries the same messages again before it reads new ones.
