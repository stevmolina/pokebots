### Changed

- A busy server keeps a quarter of its turns free for messages from people, so your message starts at once while routines and agent-to-agent work fill the rest. One agent can no longer take every background turn.
- Routines that are due at the same time start two at a time. Their order and scheduled times stay the same.
- A server under CPU or memory pressure runs fewer background turns, and gets them back step by step when the load falls. Set the server to this version to use it.
