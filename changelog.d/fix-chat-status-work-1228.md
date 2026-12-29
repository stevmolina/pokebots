### Fixed

- On servers with many agents, checking which chats were done could delay new messages. The server now reads pending replies once per check and skips empty task queues. Update the server to get this fix.
