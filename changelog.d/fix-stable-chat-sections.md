### Fixed

- A click on a chat no longer moves it between Working and Done in the sidebar. Only a real change in the
  work moves a chat: a run that starts, ends, fails or waits for you.
- A chat whose last run failed is in Done and shows "Failed". Before, it stayed in Working until you
  opened it. A chat with a message that waits for a usage limit stays in Working until the message runs.
- In the browser, a chat that works on the server is in Working before you open it, and it stays there
  while the connection returns.
- A chat stays in Working while its subagent works after the reply. For a joined server, update the
  server to this version.
