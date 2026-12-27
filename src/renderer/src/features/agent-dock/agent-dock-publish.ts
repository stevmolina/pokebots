// What the agent dock and Quick Chat send to their windows: plain copies in the bounds of the contracts,
// because the IPC clone refuses the store proxies that the app state is made of.
import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import {
  AGENT_DOCK_LIMITS,
  type AgentApproval,
  type AgentDockAgent,
  type AgentDockApproval,
  type AgentDockChat,
  type AgentDockMessage,
  type AgentDockSeatRef,
  isAttachmentSummary,
} from "@pokebots/contracts/ipc";
import { approvalIsCut } from "@pokebots/team-client/runtime-attention";
import type { AgentMessage, ComposerAgent } from "@pokebots/ui/data";
import type { AgentDockChatModel } from "@pokebots/ui/features/agent-dock/AgentDock";
import { isDockMessage } from "@pokebots/ui/features/agent-dock/AgentDockChatLog";
import { onCleanup, untrack } from "solid-js";

/** A streamed answer changes the presentation for each word. The window gets it at most this often. */
const PUBLISH_INTERVAL_MS = 150;

/**
 * Coalesces and deduplicates the presentations of a window, so a streamed answer does not build or
 * serialize one for each chunk. `build` runs only when a presentation goes out.
 */
export function createPresentationPublisher<T>(
  build: () => T,
  publish: (value: T) => Promise<void>,
): { schedule: () => void } {
  let disposed = false;
  let publishing = false;
  let dirty = false;
  let publishTimer: ReturnType<typeof setTimeout> | undefined;
  let lastPublishedAt = Number.NEGATIVE_INFINITY;
  let lastPublishedJson = "";
  onCleanup(() => {
    disposed = true;
    if (publishTimer !== undefined) clearTimeout(publishTimer);
  });
  const drain = (): Promise<void> => {
    if (!dirty || disposed) {
      publishing = false;
      return Promise.resolve();
    }
    dirty = false;
    const value = untrack(build);
    const serialized = JSON.stringify(value);
    if (serialized === lastPublishedJson) {
      publishing = false;
      return Promise.resolve();
    }
    lastPublishedJson = serialized;
    lastPublishedAt = performance.now();
    // A clone error throws at the call. It must not reach the effect, which would halt this renderer.
    return Promise.resolve()
      .then(() => publish(value))
      .catch(() => {
        lastPublishedJson = "";
      })
      .then(() => {
        if (!dirty || disposed) {
          publishing = false;
          return;
        }
        const wait = lastPublishedAt + PUBLISH_INTERVAL_MS - performance.now();
        if (wait > 0) {
          publishTimer = setTimeout(() => {
            publishTimer = undefined;
            void drain();
          }, wait);
          return;
        }
        return drain();
      });
  };
  return {
    schedule: () => {
      dirty = true;
      if (publishing) return;
      publishing = true;
      const wait = lastPublishedAt + PUBLISH_INTERVAL_MS - performance.now();
      if (wait > 0) {
        publishTimer = setTimeout(() => {
          publishTimer = undefined;
          void drain();
        }, wait);
        return;
      }
      queueMicrotask(() => {
        void drain();
      });
    },
  };
}

export function dockAgent(agent: ComposerAgent): AgentDockAgent {
  return {
    id: agent.id,
    name: agent.name.slice(0, INPUT_LIMITS.agentName),
    title: agent.title.slice(0, INPUT_LIMITS.agentTitle),
    description: agent.description.slice(0, INPUT_LIMITS.agentDescription),
    avatarSeed: agent.avatarSeed.slice(0, INPUT_LIMITS.identifier),
    avatarHue: agent.avatarHue ?? null,
    avatarColor: agent.avatarColor ?? null,
    avatarUrl: agent.avatarUrl && agent.avatarUrl.length <= INPUT_LIMITS.avatarUrl ? agent.avatarUrl : null,
    ...(agent.chatColor === undefined ? {} : { chatColor: agent.chatColor }),
  };
}

export function openChats(
  seat: AgentDockSeatRef | null,
  chat: (seat: AgentDockSeatRef) => AgentDockChatModel,
  messages: (seat: AgentDockSeatRef) => readonly AgentMessage[],
): AgentDockChat[] {
  if (!seat) return [];
  const model = chat(seat);
  return [
    {
      seat: { kind: seat.kind, id: seat.id },
      messages: messages(seat).filter(isDockMessage).slice(-AGENT_DOCK_LIMITS.messages).map(dockMessage),
      working: model.working,
      wait: model.wait,
      approval: model.approval ? dockApproval(model.approval) : null,
      prompt: model.prompt ?? null,
      takeover: model.takeover ?? null,
      usageLimit: model.usageLimit ?? null,
    },
  ];
}

/** A plain copy of an approval for the dock window. */
function dockApproval(current: { approval: AgentApproval; attempt: number }): AgentDockApproval {
  const { approval } = current;
  return {
    approval: {
      requestId: approval.requestId,
      agentId: approval.agentId,
      threadId: approval.threadId,
      turnId: approval.turnId,
      kind: approval.kind,
      command: approval.command,
      cwd: approval.cwd,
      reason: approval.reason,
      grantRoot: approval.grantRoot,
      permissions: approval.permissions
        ? {
            fileSystem: {
              read: [...approval.permissions.fileSystem.read],
              write: [...approval.permissions.fileSystem.write],
            },
            network: approval.permissions.network,
          }
        : null,
    },
    attempt: current.attempt,
    // The copy drops the runtime fields, so the cut mark goes with it on its own.
    cut: approvalIsCut(current.approval),
  };
}

function dockMessage(message: AgentMessage): AgentDockMessage {
  return {
    id: message.id.slice(0, INPUT_LIMITS.identifier),
    author: message.author,
    senderAgentId: message.senderAgentId ? message.senderAgentId.slice(0, INPUT_LIMITS.identifier) : null,
    senderMember: message.senderMember ? { id: message.senderMember.id, name: message.senderMember.name } : null,
    kind: message.kind === "error" ? "error" : "text",
    body: message.body.slice(0, INPUT_LIMITS.messageText),
    attachments: (message.attachments ?? [])
      .filter(isAttachmentSummary)
      .slice(0, INPUT_LIMITS.attachments)
      .map((attachment) => ({
        id: attachment.id,
        name: attachment.name,
        size: attachment.size,
        kind: attachment.kind,
        mimeType: attachment.mimeType,
        previewKind: attachment.previewKind,
        previewUrl: attachment.previewUrl,
      })),
  };
}
