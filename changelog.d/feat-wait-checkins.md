### Fixed

- An agent that waits for a job on its computer no longer waits for ever when the job stops. Pokebots checks the job by itself, also after a restart, and wakes the agent one time to look when the job died or got stuck. While the job is healthy, this uses no model tokens. For an event that Pokebots cannot check, such as CI, it wakes the agent from 30 minutes on to check it.
- After a crash, an agent continues the turn and the background work that the crash stopped. A turn that you stopped by quitting Pokebots still does not continue.
- An automatic update now waits for a job that an agent still waits for, for at most 12 hours.
- On a joined server, these fixes need the server to be on this version too.
