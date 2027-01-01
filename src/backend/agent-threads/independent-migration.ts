import { randomUUID } from "node:crypto";
import type { AgentSummary, ConversationMessage } from "@pokebots/contracts/ipc";
import { sourceText } from "@pokebots/i18n/source";
import type { PokebotsDatabase } from "../pokebots-database";
import type { AgentThreadRecord } from "./agent-thread-store";
import { sessionRunOn } from "./session-placement";

function command(agentId: string, taskId: string | null) {
  return "independent:" + JSON.stringify([agentId, taskId]);
}

export function requireNativeWriter(database: PokebotsDatabase, agentId: string, taskId: string | null) {
  if (database.commandResult(command(agentId, taskId)) !== undefined)
    throw new Error(sourceText("error.agent.independentReadOnly"));
}

function textEntry(message: ConversationMessage) {
  const role = message.author;
  if (
    (role !== "user" && role !== "assistant") ||
    message.status !== "completed" ||
    !message.text.trim() ||
    (message.source && message.source !== role) ||
    message.senderAgentId ||
    message.attachments?.length ||
    message.voiceRecording ||
    message.imageGeneration ||
    message.videoGeneration ||
    message.replyToMessageId ||
    message.routine ||
    message.exchange ||
    message.reaction ||
    message.reactions?.length ||
    message.questionPrompt ||
    message.plan ||
    message.subagents ||
    message.memoryChanges ||
    message.instructionsChange ||
    message.skillSuggestion ||
    message.uiBlock ||
    message.steered ||
    message.trace?.steps.some((step) => step.kind !== "message") ||
    (message.itemType && !["final_answer", "message", "userMessage", "agentMessage"].includes(message.itemType))
  )
    throw new Error("Cannot migrate this message");
  return { role, text: message.text, requestId: randomUUID() } as const;
}

export type StageConversation = (
  id: string,
  snapshot: {
    title: string;
    workspace: string;
    history: ReturnType<typeof textEntry>[];
  },
) => void;

// Keep the fence in the original database even when pairing is disabled or its
// listener fails. A receipt is durable and independent of roster and chat compaction.
export function migrateNativeConversation(
  database: PokebotsDatabase,
  agent: AgentSummary,
  task: AgentThreadRecord | null,
  busy: boolean,
  stage: StageConversation,
) {
  const key = command(agent.id, task?.taskId ?? null);
  const existing = database.commandResult(key);
  if (typeof existing === "string") return existing;
  const threadId = task?.threadId ?? agent.threadId;
  if (
    existing !== undefined ||
    !threadId ||
    busy ||
    database.connection.isTransaction ||
    agent.provider !== "codex" ||
    agent.access === "workspace" ||
    agent.pendingRuntime ||
    agent.additionalFolders?.length ||
    agent.excludedFolders?.length ||
    (task &&
      (task.origin !== "user" ||
        task.routineId ||
        task.closedAt ||
        task.branch ||
        (task.runtime && (task.runtime.provider !== "codex" || task.runtime.model !== agent.model)))) ||
    sessionRunOn(database, agent.id, task?.threadId ?? null) !== null
  )
    throw new Error("Cannot migrate this conversation");
  const snapshot = database.readConversation(agent.id, threadId);
  if (snapshot.activeTurnId || !snapshot.messages.length) throw new Error("Conversation unavailable");
  const id = randomUUID();
  stage(id, {
    title: task?.title || agent.name,
    workspace: agent.workspacePath,
    history: snapshot.messages.map(textEntry),
  });
  return database.dispatch(
    key,
    [
      {
        aggregateType: "independent-thread",
        aggregateId: id,
        eventType: "independent-thread.migrated",
        payload: { threadId },
      },
    ],
    () => id,
  );
}
