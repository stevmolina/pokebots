// The chat that main publishes to the agent dock window and to the Quick Chat window, as the shared chat
// component reads it, and the answers that the window sends back.

import type {
  AgentApproval,
  AgentDockAction,
  AgentDockApproval,
  AgentDockChat,
  AgentRuntimeApproval,
} from "@pokebots/contracts/ipc";
import type { AgentMessage } from "@pokebots/ui/data";
import type { AgentDockChatAnswers, AgentDockChatModel } from "@pokebots/ui/features/agent-dock/AgentDockChatLog";
import { agentDockPort } from "./agent-dock-port";

export const EMPTY_DOCK_CHAT: AgentDockChatModel = {
  messages: [],
  working: false,
  wait: null,
  approval: null,
  prompt: null,
  takeover: null,
  usageLimit: null,
};

export function dockChatModel(chat: AgentDockChat): AgentDockChatModel {
  return {
    messages: chat.messages.map(
      (message): AgentMessage => ({
        id: message.id,
        author: message.author,
        ...(message.senderAgentId ? { senderAgentId: message.senderAgentId } : {}),
        ...(message.senderMember ? { senderMember: message.senderMember } : {}),
        kind: message.kind,
        body: message.body,
        time: "",
        attachments: message.attachments,
      }),
    ),
    working: chat.working,
    wait: chat.wait,
    approval: chat.approval ? { approval: shownApproval(chat.approval), attempt: chat.approval.attempt } : null,
    prompt: chat.prompt,
    takeover: chat.takeover,
    usageLimit: chat.usageLimit,
  };
}

/** The actions that answer a request of a chat. Both windows send them to the main renderer. */
export type DockAnswerAction = Extract<
  AgentDockAction,
  { type: "respond-approval" | "answer-prompt" | "respond-takeover" | "usage-limit-send" | "usage-limit-wait" }
>;

/**
 * The main renderer answers the requests of the chat. A failed answer comes back as a new attempt of
 * the same request, so the card shows its controls again. A password or a code goes to main from this
 * window, and not through the main renderer.
 */
export const dockChatAnswers = (
  serverId: string,
  perform: (action: DockAnswerAction) => Promise<void>,
): AgentDockChatAnswers => ({
  approval: async (approval, decision) => {
    await perform({
      type: "respond-approval",
      serverId,
      agentId: approval.agentId,
      requestId: approval.requestId,
      decision,
    });
    return true;
  },
  prompt: async (prompt, answers) => {
    await perform({
      type: "answer-prompt",
      serverId,
      agentId: prompt.agentId,
      threadId: prompt.threadId,
      requestId: prompt.requestId,
      answers,
    });
    return true;
  },
  takeover: async ({ request }, decision) => {
    await perform({
      type: "respond-takeover",
      serverId,
      agentId: request.agentId,
      threadId: request.threadId,
      requestId: request.requestId,
      decision,
    });
    return true;
  },
  secret: (_takeover, input) => agentDockPort().agent.respondToBrowserSecret(input, serverId),
  usageLimitSend: async (limit, option, remember) => {
    await perform({
      type: "usage-limit-send",
      serverId,
      agentId: limit.agentId,
      optionKey: option.key,
      remember,
    });
    // The result comes with a later presentation: the card goes, or a failure shows it again. Until
    // then the card stays busy, so this promise does not settle.
    await new Promise<never>(() => undefined);
  },
  usageLimitWait: (limit) =>
    void perform({ type: "usage-limit-wait", serverId, agentId: limit.agentId }).catch(() => undefined),
});

/** The approval as the card reads it. A cut approval gets its runtime mark back, so the card offers only Deny. */
function shownApproval(current: AgentDockApproval): AgentApproval {
  if (!current.cut) return current.approval;
  const cut: AgentRuntimeApproval = { ...current.approval, truncated: true };
  return cut;
}
