### Changed

- Server updates are now only a restart when the database format stays the same, which is nearly every update. The old version comes back on the same data when the new one does not start. An update that changes the databases first copies only the databases, settings and keys.
- The daily backup of an instance (`docker/instances`) copies only the databases, settings and keys, and no longer stops the agents. `openbot-instance backup <name>` still makes a full backup with the agent folders.
