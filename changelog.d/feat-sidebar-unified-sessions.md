### Changed

- The Folders view and the Active view of the sidebar now use the same row: a full-height bot
  picture, the title, and the machine as a small icon at the right edge. An unread reply is a bold
  title; the blue dot is gone.
- The sessions of a bot hang from its picture on a thin branch line, and their titles start where
  the bot name starts. The toggle left of the bot is gone: a click on the bot hides and shows them.
- An Active row shows Snooze, Settle and More buttons on hover, and no clock time, since its status
  already says how long ago.

### Fixed

- A click on a bot in the Folders view now hides and shows its sessions. Before, a bot with three
  sessions or fewer did not hide them, and a bot with more did not hide them to none.
- The Active shelves keep a session in the right place when it starts, ends, is settled, is snoozed,
  or its server reconnects. A new turn starts at its own time, and settle and snooze keep their time
  when the host clock runs ahead.
- Server icons in sidebar rows are no longer cut at the edges.
