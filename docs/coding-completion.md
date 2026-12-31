# Coding completion

A coding request stays open until GitHub has the work. A chat with an open request reads as Working, also when its last turn ended with "done". The host wakes the agent that owns the request, or asks the person when only a person can continue.

It is on by default, on a computer and on a server. It needs a GitHub connection, or public repositories.

## Rules

- Each message that a person writes in a chat is read before its turn starts. When it asks for a change of code, the host stores the criteria first. Messages of routines, other agents, channels, external chats and the host do not count.
- The default finish is a merge into the default branch of each repository. "Do not merge", "ask me before merging" or "I'll review it" ends with an open pull request, because the person approves the merge. When somebody merges it anyway, the owner reports that. The person can name another branch, or ask for a deployment too. After "to" or "into" only a usual branch name (`develop`, `release/1.2`) or the word "branch" counts.
- A pull request is required by design, because GitHub proves nothing without one. "Keep it local", "do not commit", "no PR" and "push directly to main" start no tracked work, and pause open work.
- "Implement ..." is a coding request for any object, except for things of people such as a hiring process or a budget. A request to build and to merge needs no other word about code.
- "Do not merge that unrelated PR" sets no limit on this work. "Do not merge #12" limits only the work that has #12. Text that describes a feature ("support cancel and deploy", "workers must not merge ...") sets no limit either.
- A link to a pull request is a part of the work only when the person asks to merge, ship or finish it. A link that shows an example or a cause is not. A merge from before the request does not answer a request for new code.
- When the work was already merged before the request, the agent settles it alone. It compares the merge with the request, then calls `add_pull_request` with a `reason` that says how the merge completes the request. GitHub still has to confirm the merge, and the person still gets the report. A later request for new code needs its own pull request. The person never gets a question about whether a merged pull request belongs to the request or completes it.
- A chat that a person started and that opens a pull request gets the same criteria, also when the message did not read as a coding request.
- The chat of the request owns the work. Pull requests of its workers belong to it, also of workers of other agents. A worker cannot change or release the request.
- Only GitHub proves a merge. The text of an agent never does.
- GitHub can say "blocked" for a moment after the checks. A missing review becomes a question only after 10 minutes on the same commit. Requested changes are work for the agent.
- When the budget of GitHub reads ends in a sweep, the work that waited longest goes first in the next one. A read that the budget stopped starts no timer, no wake and no question.
- After the merge, the work ends with at most one report. A completed reply after the merge that names each pull request is the report, in any language and with any words. Without such a reply, the host wakes the owner one time, and the end of that turn ends the work, whatever the reply says. A message, a question or a Stop during that turn does not cause a second report. The person gets no question about the report after it. The host sends a new report wake only when the turn of the last one did not run or failed, or when another pull request was merged after it.
- Without a requested release or deployment, a report can say that the app build or the server install is still pending. When the request asked for a release or deployment, the work ends only after its proof. Then the end of one report turn ends the work too, in any language, unless the report says that the delivery is still pending. A reply from before that turn counts only when it says that the pull requests are merged and live, because it can be older than the proof. While the delivery is pending, the owner waits with `await_event`, not in an open turn, and the host sends no wake during that wait. Without a wait, three reports that say "pending" give one question.
- Failed checks, stalled checks, missing deployment evidence and reports whose turn failed continue after three attempts, each 15 minutes, up to the existing limit of 24 wakes per message. Other blockers give one question after three wakes without progress. A question of the agent in the same chat comes first.
- Stop, and Skip on such a question, pause the work. The next message of the person continues it. A restart is not a Stop, and neither is "Send now" on a queued message.
- "Don't code yet", "stop, I will do it myself" and similar words pause it too. Then only a request to go on continues it: a new coding request, "merge it", "go ahead", "continue" or "yes".
- A message that is canceled in the queue ends its request, or gives open work back its state before the message. An edited one is read again.
- Paused work and questions without a change for 60 days end as canceled.

## Local edits and review

A completed source file edit in a personal chat can start tracking when the wording missed the request. The host also recognizes a successful Git commit with a local-only completion report. It ignores failed turns, pending user instructions, explicit local work and read-only requests. The owner checks that the person asked for a repository change before publishing anything. The isolated coding process supplies the patch. The owner handles GitHub with its own existing permissions.

A ready PR must clear conflicts, failed or pending checks and requested changes. An explicit draft can stay a draft. Requests for live data migrations, deletion of customer data or production credential rotation default to review. The owner must assess the actual diff, keep other sensitive work open for approval and use auto-merge only for low-risk changes. The host reads GitHub and does not control write access.

## States

| State | In the chat | What happens next |
| --- | --- | --- |
| `open` | Working | The host reads GitHub after each turn and each minute, and wakes the owner when it can do something |
| `reporting` | Working | The owner reports the result, one time for each merge |
| `needs-user` | Needs You | The answer, or any message of the person, continues the work |
| `paused` | As its last turn ended | The next message of the person continues it, or only a request to go on after a pause with words |
| `done`, `canceled` | As its last turn ended | Nothing |

The first turn of the owner in each provider session gets the criteria and the `ship` skill: of the workspace, of `~/.agents/skills`, or a short built-in one. The block is not in the chat, the history or the search.

## Tool

`openbot.coding_work` is for the agent: `status`, `add_pull_request`, `replace_pull_request`, `release` (the request needs no code), `needs_user`, `deployment` (the URL of the workflow run) and `rescope`. `rescope` needs a quote that a person wrote in this chat after the request, with at least 8 characters. The full message around the quote must ask for exactly this change, and no later message for another one. The host keeps these messages in memory only, so after a restart the agent uses `needs_user`.

`add_pull_request` takes a pull request of any repository that GitHub can read. The host finds most pull requests alone: it reads the output of `gh pr create`, also inside a longer script or a remote shell. `replace_pull_request` drops a pull request that the person named only after a "yes" of the person to a `needs_user` question with its URL.

## Switch and files

`OPENBOT_CODING_COMPLETION=off` and a restart turn it off. Then no message is read, no turn gets the block, no chat is held and the tool is not in the list. The records stay on the disk.

The records are in `<user-data>/coding-completion-v1.json`. They hold criteria, pull requests, names of repositories and counters, and no message text except the question that the host asks. A damaged file moves aside. A file of a newer version, or one that cannot be read, stays as it is, and coding completion is off until the next start.

A development build can shorten the sweep with `OPENBOT_DEV_CODING_SWEEP_MS` and the wait before a wake with `OPENBOT_DEV_CODING_WAKE_MS`.

## Code

- `src/backend/coding-completion/`: the engine, the tool, `coding-request.ts` with its vocabulary `coding-words.ts`, which read a message, and `coding-chats.ts`, which connects the engine to the chats.
- `src/main/coding-github.ts`: the GitHub reads. `src/main/coding-completion-host.ts`: the sweeps and the texts for the person.
- [Verified completion](verified-completion.md) is a separate policy of a server. When it holds a chat, coding work waits for it too.
- Checks: `bun scripts/coding-completion-e2e.ts`, `bun scripts/coding-github-e2e.ts` and `bun scripts/coding-completion-host-e2e.ts`.
