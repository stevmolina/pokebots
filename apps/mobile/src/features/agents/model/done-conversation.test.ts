import type { AgentTask, ConversationMessage, ConversationSnapshot } from "@pokebots/contracts/ipc";
import { describe, expect, it } from "vitest";
import { latestDoneConversation, latestDoneReply } from "./done-conversation";

const at = (minute: number) => `2026-12-09T15:${String(minute).padStart(2, "0")}:00.000Z`;
const reply = (minute: number, patch: Partial<ConversationMessage> = {}): ConversationMessage => ({
  id: `message-${minute}`,
  author: "assistant",
  status: "completed",
  text: `Reply ${minute}`,
  createdAt: at(minute),
  ...patch,
});
const snapshot = (...messages: ConversationMessage[]): ConversationSnapshot => ({
  agentId: "bot",
  threadId: "conversation",
  activeTurnId: null,
  revision: 1,
  messages,
});
const task = (id: string, state: AgentTask["state"] = "idle"): AgentTask => ({
  id,
  agentId: "bot",
  threadId: `conversation-${id}`,
  origin: "user",
  title: `Thread ${id}`,
  state,
  outcome: null,
  hold: null,
  activeTurnId: null,
  progress: null,
  error: null,
  queuedMessages: [],
  createdAt: at(0),
  updatedAt: at(59),
  closedAt: state === "closed" ? at(59) : null,
});

describe("the latest Done conversation", () => {
  it("uses the time of the reply and switches back when the main chat has a newer reply", () => {
    const threads = [
      { task: task("older"), reply: latestDoneReply(snapshot(reply(2))) },
      { task: task("latest"), reply: latestDoneReply(snapshot(reply(8))) },
    ];
    expect(latestDoneConversation(reply(5), threads)).toEqual({
      taskId: "latest",
      title: "Thread latest",
      reply: { text: "Reply 8", createdAt: at(8) },
    });
    expect(latestDoneConversation(reply(9), threads)).toBeNull();
    expect(latestDoneConversation(reply(8), threads)).toBeNull();
  });

  it("skips archived and empty threads even if their task metadata is newer", () => {
    expect(
      latestDoneConversation(reply(5), [
        { task: task("archived", "closed"), reply: reply(9) },
        { task: task("empty"), reply: latestDoneReply(snapshot()) },
        { task: task("loading"), reply: undefined },
        { task: task("open"), reply: reply(3) },
      ]),
    ).toBeNull();
  });

  it("ignores prompts, commentary, blank replies, and text still streaming", () => {
    expect(
      latestDoneReply(
        snapshot(
          reply(4),
          reply(5, { author: "user" }),
          reply(6, { itemType: "commentary" }),
          reply(7, { text: " " }),
          reply(8, { status: "streaming" }),
        ),
      ),
    ).toEqual({ text: "Reply 4", createdAt: at(4) });
  });
});
