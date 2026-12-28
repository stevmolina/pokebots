### Changed

- Text from Claude, Pi, OpenCode and Antigravity now shows as it arrives in both response styles. These agents do not say at first whether a text is a progress note or the answer, so a note can look like an answer for a moment. In the Natural style it stays as a note; in the Classic style it moves to the steps. On a joined server, the server must also have this version for Claude.

### Fixed

- The web client deletes the copies of chat pages that an earlier version saved in the browser. The app did not use them any more, and signing out did not delete them.
- When a Claude Stop hook asks for a reply again, a restart no longer adds a second copy of both replies to the chat.
