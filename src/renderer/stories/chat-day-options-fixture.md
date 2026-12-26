# Fixture for option A

Option A is one expandable summary per local day in the desktop chat. Use this fixture. Do not copy the rows into another file.

The module is `src/renderer/stories/chat-day-options-fixture.ts`.

## Load

Import these names:

- `CHAT_DAY_OPTIONS_ROWS` gives every row, oldest first.
- `CHAT_DAY_OPTIONS_COUNTS` gives the counts to show.
- `chatDayOptionsMessages()` gives the same rows as `AgentMessage` values for the real chat.
- `chatDayOptionsByDay(day)` gives one day.
- `chatDayOptionsClock(day, index)` gives the local time. Index 0 is 09:00 on that day. Rows use index 1 and later.
- `chatDayOptionsRoutineIds()` gives the routine ids.

A row has `day` (`yesterday` or `today`), `role` (`task`, `agent-message`, or `human`), `failed`, optional `error`, and `message`.

## Counts

| Day | Tasks | Agent messages | Failures | Human messages |
| --- | --- | --- | --- | --- |
| Yesterday | 5 | 25 | 0 | 0 |
| Today | 1 | 68 | 1 | 2 |

The one failure is today's task, Morning check. Its `error` is "The source index did not answer." The two human messages are one exchange: the person asks, and the agent answers. They are `role: "human"`, including the agent's answer.

## What A draws

1. Build one closed summary for yesterday and one for today.
2. Read the day from `chatDayOptionsClock`. Pass the row time to the chat day label (`chat.day.today`, `chat.day.yesterday`). Do not use a fixed calendar date.
3. The summary counts completed tasks (`role === "task"` and `failed === false`) and agent messages (`role === "agent-message"`).
4. Leave the failed task in the chat, under that day's summary. Show `error` with it. Do not count it as completed.
5. Leave both human messages in the chat, in time order, under today's summary.
6. Opening a summary shows that day's tasks and agent messages from `chatDayOptionsByDay`, oldest first.
7. Closing it hides those rows again. The failure and the human exchange stay visible.

## Clock

`chatDayOptionsClock` uses the computer's local day, at 09:00, then adds 15 seconds per index. Every row of a day is less than one hour from index 0. A preview divider may use index 0. Do not put a stored row on index 0.

## Check

Importing the module throws if a count, the failure, or the time order is wrong.
