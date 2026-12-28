### Changed

- On a slow connection, a chat on a joined server catches up faster. When a message is new, edited or deleted, the server sends only that change, not the full page again. In a test of a large chat on a slow link, this took about 0.3 seconds instead of 2.3. The server must also be on this version.
