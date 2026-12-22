### Changed

- A new thread opens as soon as you send its first message, also on a slow connection. Before, the thread waited for the server to answer. You can type and send the next message at once, and open another chat while the thread starts.
- A new model, reasoning level or provider in a thread shows at once, and quick changes send only the first and the last choice. Before, each choice waited for the server in turn.

### Fixed

- A new thread that loses its connection while it starts now stays on screen and starts by itself when the server is back, one time only. Before, it showed "Not delivered". A server on an older version still waits for your Retry.
- Text that you type while a new thread starts now stays in the message box. Before, it went away when the thread opened.
- A second message in a new thread that still starts now goes to the same thread. Before, it could start another thread.
- A thread that works no longer reads the whole chat list from its server again for each progress line. Before, this could fill a slow connection.
