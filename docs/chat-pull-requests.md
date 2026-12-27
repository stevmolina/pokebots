# Settle a completed chat when its pull request closes

Turn on **Settle when pull requests merge** in Server Settings. Update the server and
each client. The setting also covers a close without a merge for pull requests opened by
the agent. The idle time is a separate setting.

- While the agent works, the chat stays in Working. After the agent finishes, it can
  stay in Done until GitHub confirms that all tracked pull requests have closed.
- The server can recognize a successful GitHub creation result or an explicit report
  such as “I opened PR” followed by its GitHub URL. A link alone does not establish
  who opened it. The existing merge rule for read chats still applies to plain links.
- A native subagent or a side task of the same agent can supply the result. A new
  request in a side task separates that task from its parent. Older detached tasks
  without a saved parent link cannot update the parent.
- The server checks GitHub for the state and time of the close. Anyone with permission
  can close the pull request. Open results are cached for ten minutes. If GitHub cannot
  answer, the server can take an hour to retry. Private repositories need a GitHub
  connection or a signed-in GitHub CLI on the server.
- For the server owner, a verified close can settle a completed chat before the owner
  reads the result. Other members keep their unread chats. A pin, a snooze or a manual
  reopen takes priority. A new user message wakes the chat.
