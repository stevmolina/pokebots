import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import type { BusySendChoice } from "@/features/chat/components/chat-composer";
import {
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import type { BusySendAction } from "@/features/workspace/model/workspace-types";
import { useText } from "@/shared/lib/text";

export interface BusySend {
  /** What a press and hold on Send does. Undefined while it does nothing more than a tap. */
  choice: BusySendChoice | undefined;
  /** The composer's empty text while the agent works: what a tap and a hold do. */
  placeholder: string | undefined;
}

/**
 * The second way to send while an agent works, as desktop's Enter and Cmd+Enter: a tap follows the
 * agent's busy-message mode, and a press and hold does the other. `steer` takes the message into the
 * running turn; `queue` holds it for after the turn, on a host with `message-queue-only-v1`.
 *
 * Only an owner or admin can read the agent's mode. For a member, the hold asks which of the two.
 * An agent whose provider cannot steer, and a channel, offer nothing: a tap queues, and the queue
 * offers Send now.
 */
export function useBusySend({
  serverId,
  agentId,
  busy,
  steers,
}: {
  serverId: string;
  /** Null for a channel. */
  agentId: string | null;
  /** A turn runs in this chat. */
  busy: boolean;
  /** The agent's provider can take a message into a running turn. */
  steers: boolean;
}): BusySend {
  const { t } = useText();
  const queryScope = useQueryScope();
  const workspace = useMobileWorkspaceReader();
  const canQueue = useMobileWorkspaceSelector((current) => current.canQueueOnly(serverId));
  const readsMode = useMobileWorkspaceSelector((current) => current.canManageAgentHostSettings(serverId));
  const active = busy && steers && agentId !== null;
  // The same record as Agent info > Advanced, so a change there shows here.
  const settings = useQuery({
    queryKey: queryKeys.agentRecord(queryScope, serverId, agentId ?? "", "host"),
    queryFn: () => workspace().loadAgentHostSettings(agentId ?? "", serverId),
    enabled: active && readsMode,
    retry: false,
    staleTime: 60_000,
  }).data;
  const mode = settings ? (settings.busyMessageMode ?? settings.defaultBusyMessageMode) : null;

  return useMemo((): BusySend => {
    if (!active) return { choice: undefined, placeholder: undefined };
    const label = (action: BusySendAction) =>
      action === "queue" ? t("mobile.chat.composer.busy.queue") : t("mobile.chat.composer.busy.steer");
    const title = t("mobile.chat.composer.busy.title");
    // The mode is known: the hold does the other.
    if (mode === "steer") {
      return canQueue
        ? {
            choice: {
              title,
              hint: t("mobile.chat.composer.busy.holdQueues"),
              actions: [{ action: "queue", label: label("queue") }],
            },
            placeholder: t("mobile.chat.composer.busy.placeholderSteers"),
          }
        : { choice: undefined, placeholder: undefined };
    }
    if (mode === "queue") {
      return {
        choice: {
          title,
          hint: t("mobile.chat.composer.busy.holdSteers"),
          actions: [{ action: "steer", label: label("steer") }],
        },
        placeholder: t("mobile.chat.composer.busy.placeholderQueues"),
      };
    }
    // A member cannot read the mode: the hold asks. A host that cannot hold a message leaves steer.
    if (!canQueue) {
      return {
        choice: {
          title,
          hint: t("mobile.chat.composer.busy.holdSteers"),
          actions: [{ action: "steer", label: label("steer") }],
        },
        placeholder: undefined,
      };
    }
    return {
      choice: {
        title,
        hint: t("mobile.chat.composer.busy.holdChooses"),
        actions: [
          { action: "steer", label: label("steer") },
          { action: "queue", label: label("queue") },
        ],
      },
      placeholder: t("mobile.chat.composer.busy.placeholderChooses"),
    };
  }, [active, mode, canQueue, t]);
}
