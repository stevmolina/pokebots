### Fixed

- When the connection to a joined server drops while you send a message, the chat now shows one short line under the message instead of three error texts above it. It says "Connection lost. Waiting to reconnect…" and, after the reconnect, checks the chat by itself: a message that arrived clears, and one that did not says "Not delivered" with a Send again button. The error code moved behind Details. Messages queued behind it now say "Waiting to send". This works on desktop and in the web client.
