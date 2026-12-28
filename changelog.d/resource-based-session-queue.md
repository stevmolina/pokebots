### Changed

- Pokebots no longer limits how many chats run at the same time. It looks at the free CPU, memory and disk of each machine, so a healthy server runs as many chats as fit. You can still set your own limit in Server Settings.
- A first message with **Auto** always creates the chat and saves the message. When every machine is busy, the message waits in the queue, shows why, and starts by itself when a machine has room, also after a restart. You can cancel it while it waits.
- A chat on a busy remote machine waits for that machine. Before, the message failed. To use all of this, update the server and its remote machines.
