### Fixed

- Finished chats now move to the settled list by themselves more often. A chat that you read while its reply was still arriving, or that got a quiet routine answer after you read it, settles after 30 minutes. A later quiet routine answer does not wake it.
- A chat that a person stopped or that a restart interrupted settles when the agent starts a new worker that continues its work. If you read it, it also settles after 24 hours with no new work, unless a linked pull request is open. Update the server to use this fix.
