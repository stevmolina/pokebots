import type { AgentSteerWait, ConversationMessage, ConversationSnapshot } from "@pokebots/contracts/ipc";
import type { MockPokebotsOptions } from "../src/preview/mock-pokebots";
import { STORY_AGENT, STORY_SNAPSHOTS } from "./fixtures";

const TURN_ID = "turn-steer-wait";
const STEER_ID = "delivery-steer-wait";

/** A turn that runs a long command, and a message that the person sent while it runs. */
export function steerWaitMessages(): ConversationMessage[] {
  const at = (secondsAgo: number) => new Date(Date.now() - secondsAgo * 1_000).toISOString();
  return [
    {
      id: "message-steer-ask",
      author: "user",
      source: "user",
      text: "Run the full test suite and fix what fails.",
      createdAt: at(160),
      status: "completed",
    },
    {
      id: "message-steer-reply",
      turnId: TURN_ID,
      author: "assistant",
      source: "assistant",
      text: "I started the tests. They take about three minutes.",
      createdAt: at(150),
      status: "completed",
    },
    {
      id: STEER_ID,
      turnId: TURN_ID,
      author: "user",
      source: "user",
      text: "Skip the slow browser tests, please.",
      createdAt: at(40),
      status: "completed",
      steered: true,
    },
  ];
}

/** The wait of that message. It is old enough to show at once. */
export function steerWait(taskId: string | null = null): AgentSteerWait {
  return {
    agentId: STORY_AGENT.id,
    taskId,
    deliveryId: STEER_ID,
    turnId: TURN_ID,
    since: new Date(Date.now() - 40_000).toISOString(),
  };
}

/** The agent's own chat with that turn. "Send now" ends the wait. */
export function steerWaitOptions(): MockPokebotsOptions {
  const snapshot: ConversationSnapshot = {
    agentId: STORY_AGENT.id,
    threadId: STORY_AGENT.threadId,
    activeTurnId: TURN_ID,
    revision: 1,
    messages: steerWaitMessages(),
  };
  return { snapshots: { ...STORY_SNAPSHOTS, [STORY_AGENT.id]: snapshot }, steerWaits: [steerWait()] };
}
