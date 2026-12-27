# Coding completion

A coding request stays open until GitHub has the work. A chat with an open request reads as Working, also when its last turn ended with "done". The host wakes the agent that owns the request, or asks the person when only a person can continue.

It is on by default, on a computer and on a server. It needs a GitHub connection, or public repositories.

## Rules

- Each message that a person writes in a chat is read before its turn starts. When it asks for a change of code, the host stores the criteria first. Messages of routines, other agents, channels, external chats and the host do not count.
- The default finish is a merge into the default branch of each repository. "Do not merge" or "open a PR for my review" ends with an open pull request. The person can name another branch, or ask for a deployment too.
- A chat that a person started and that opens a pull request gets the same criteria, also when the message did not read as a coding request.
- The chat of the request owns the work. Pull requests of its workers belong to it, also of workers of other agents. A worker cannot change or release the request.
- Only GitHub proves a merge. The text of an agent never does.
- After the merge, the owner reports the result to the person. Then the chat is done.
- Three wakes without progress give one question in Needs You with the reason. A question of the agent in the same chat comes first.
- Stop, and Skip on such a question, pause the work. The next message of the person continues it. A restart is not a Stop.
- A message that is canceled in the queue ends its request. An edited one is read again.

## States

| State | In the chat | What happens next |
| --- | --- | --- |
| `open` | Working | The host reads GitHub after each turn and each minute, and wakes the owner when it can do something |
| `reporting` | Working | The owner reports the result |
| `needs-user` | Needs You | The answer, or any message of the person, continues the work |
| `paused` | As its last turn ended | The next message of the person continues it |
| `done`, `canceled` | As its last turn ended | Nothing |

The first turn of the owner in each provider session gets the criteria and the `ship` skill: of the workspace, of `~/.agents/skills`, or a short built-in one. The block is not in the chat, the history or the search.

## Tool

`openbot.coding_work` is for the agent: `status`, `add_pull_request`, `replace_pull_request`, `release` (the request needs no code), `needs_user`, `deployment` (the URL of the workflow run) and `rescope`. `rescope` needs a quote that a person wrote in this chat after the request, with at least 8 characters.

## Switch and files

`OPENBOT_CODING_COMPLETION=off` and a restart turn it off. Then no message is read, no turn gets the block, no chat is held and the tool is not in the list. The records stay on the disk.

The records are in `<user-data>/coding-completion-v1.json`. They hold criteria, pull requests and counters, and no message text except the question that the host asks.

A development build can shorten the sweep with `OPENBOT_DEV_CODING_SWEEP_MS` and the wait before a wake with `OPENBOT_DEV_CODING_WAKE_MS`.

## Code

- `src/backend/coding-completion/`: the engine, the tool, and `coding-chats.ts`, which connects the engine to the chats.
- `src/main/coding-github.ts`: the GitHub reads. `src/main/coding-completion-host.ts`: the sweeps and the texts for the person.
- [Verified completion](verified-completion.md) is a separate policy of a server. When it holds a chat, coding work waits for it too.
- Checks: `bun scripts/coding-completion-e2e.ts`, `bun scripts/coding-github-e2e.ts` and `bun scripts/coding-completion-host-e2e.ts`.
