### Fixed

- A click on a bot in the Folders view now hides and shows its sessions. Before, a bot with three
  sessions or fewer did not hide them, and a bot with more did not hide them to none.
- The Active shelves keep a session in the right place when it starts, ends, is settled, is snoozed,
  or its server reconnects. A new turn starts at its own time, and settle and snooze keep their time
  when the host clock runs ahead.
