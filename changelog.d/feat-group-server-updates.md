### Changed

- A server restarts for updates less often. A restart that nobody asked for right now waits until the agents are idle, and at least 3 hours after the last update: the automatic install, a retry of "Update all", and the update of a server as the desktop app restarts into its own update. "Update all" and the Update button of a server still install now. One request cannot restart a server twice. The 3 hours need the server to be on the new version too.
- The Updates list says "Restarting to update" for a server that restarts into its update, and "Can't reach it now" for a server that it cannot reach.
