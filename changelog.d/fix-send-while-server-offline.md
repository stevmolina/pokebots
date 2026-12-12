### Fixed

- A message that you send to a joined server that is offline, connecting, or reconnecting now waits in the chat as "Waiting for <server> to reconnect". It goes out once when that server connects again. You can edit or cancel it while it waits. Other servers and agents on this computer keep working.
- When the connection drops while a message is on its way, the app sends it again after the reconnect only on a server that drops a repeat of the same message. A message that the server refused stays "Not sent" with its error, and the app never sends it again by itself.
