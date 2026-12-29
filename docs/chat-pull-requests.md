# Settle a completed chat when its pull request closes

Turn on **Settle when pull requests merge** in Server Settings. Update the server and
each client. The setting also covers a close without a merge for pull requests opened by
the agent. The idle time is a separate setting.

- While the agent works, the chat stays in Working. After the agent finishes, it can
  stay in Done until GitHub confirms that all tracked pull requests have closed.
- The server can recognize a successful GitHub creation result or an explicit report
  such as “I opened PR” followed by its GitHub URL. A link alone does not establish
  who opened it. Reports inside fenced code examples do not count.
  The existing merge rule for read chats still applies to plain links.
- A native subagent or a side task of the same agent can supply the result. A new
  request in a side task separates that task from its parent. Older detached tasks
  without a saved parent link cannot update the parent.
- For an agent-opened pull request, the server also needs a successful close or merge
  from the same chat or a linked worker. It compares the repository, number, outcome
  and time with GitHub. A shared login, a request to merge later, or a message that
  says “closed” is insufficient. Use a GitHub tool with a structured result or a
  direct GitHub CLI command with the pull request URL or a number and `-R owner/repo`.
  Older chats without a saved close action stay visible.
- Open results are cached for ten minutes. If GitHub cannot
  answer, the server can take an hour to retry. Private repositories need a GitHub
  connection or a signed-in GitHub CLI on the server.
- For the server owner, a verified close can settle a completed chat before the owner
  reads the result. Other members keep their unread chats. A pin, a snooze or a manual
  reopen takes priority. A new user message wakes the chat.

## Review a linked pull request

Update the desktop, web or phone client and its host. The optional `chat-pulls-v1` capability
adds the Pull requests pane. On older servers a GitHub link still opens as a link.
This view works independently of the settlement setting.

The host uses its GitHub connection or signed-in GitHub CLI. Public reads can work
without a sign-in. Credentials stay on the host. The list shows up to 20 links from
visible open agent chats. For members and admins, plain links use public GitHub reads only. The agent must
have reported opening a pull request before they can read it with the host account. Only the owner sees links from owner-only threads. Channels and
external messages are excluded.

Select a card to view checks, commits and comments. Open Changes for the file patches.
Each section shows up to 100 results. GitHub can omit large or binary patches.
The host shares reads for 20 seconds. Visible cards and panels refresh on focus and every 65 seconds while
the chat is visible.

Owners and admins act with the host's GitHub account. Merge combines commits by
default. Open the menu to keep all commits or rebase. GitHub must allow the method
and automatic merging. The host checks the selected commit before merging. If a
reply is lost, check GitHub before you try again.

Update both ends for reviewer and label changes. A detail response with a reviewer
list (even an empty one) enables the new actions. Older hosts omit that field.
Owners and admins can edit an open request, add or remove a label, and request
or cancel a review by GitHub username. The host checks the last update time
before saving the title and description. Review decisions use the first 100
reviews. Team requests are read-only. Copy the checkout command to use it in
a terminal with GitHub CLI. The app does not run the command.

Update both ends again for review threads. A detail that includes `threads`
(even an empty list) enables replies, line comments, resolve, a review,
draft or ready, close or reopen, and rerun of a failed Actions job. An
`assignees` list enables assignees. `behind: true` enables updating the
branch. Older hosts omit those fields, and the new controls stay hidden.
The host checks the commit before a line comment, a review, a merge, or a
branch update. A lost write is not retried. Credentials stay on the host.

### On the phone

A card shows under the message with the link. Tap it to open the pull request. The
More menu of a chat has Pull requests, the list for that chat. The rows that need
you come first. If the server is older, the menu item and the cards do not show, and
the link opens in the browser.

The pull request screen has the same sections and the same permissions as the desktop
pane. All edits are in its menu. The main merge button asks once before it merges. The
button to ask the bot for a fix puts a draft in the message field. You send it.
