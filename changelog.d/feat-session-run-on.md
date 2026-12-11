### Added

- Run a bot's chat on another computer. A bot lives on one server, which keeps its chats, memories, instructions and routines. A new "Run on" menu under the message box lets each chat or side thread run its agent on your own computer instead, with your files and your provider sign-ins. You can choose it in the desktop app and the web app.
- Switch a chat to another computer at any time between turns. The history goes with it. If the work folder is a git repository with a remote, its work moves on a branch named `pokebots/session-<id>`. Processes, browser tabs and files that git does not hold stay on the old computer.
- A new setting, "Let my bots run sessions on this computer", under Settings > Computer Use. It is off for every server. It works only on a server where you are the only member, and only for your own bots. A dot in the window shows a running session, and Stop ends it and turns the setting off.
- A computer that is offline shows as offline in the menu. A chat set to run there stops with a clear message and does not fall back to the server.
- A joined server must also be on this version to use "Run on". Images and files that you attach to a message on the server are not available on the other computer. Routines, and the main chat of a bot when it answers in a channel or a messaging app, keep running on the server.
