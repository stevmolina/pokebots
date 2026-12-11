### Fixed

- A VPS server keeps working while its host makes the backup copy before an update. It goes offline once, for the short final copy, and no longer restarts on the old build in the middle. Update the VPS host script with `openbot-vps-update setup` to get this.
- If work starts while the backup copy runs, the update restart waits for idle again instead of interrupting it.
- The VPS update log now records how long the server was unavailable.
