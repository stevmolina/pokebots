import type { ThreadSettlementPatch } from "@pokebots/contracts/ipc";
import type { MobileTextKey } from "@pokebots/i18n/mobile";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { useMobileWorkspaceReader } from "@/features/workspace/context/mobile-workspace-context";
import type { AgentChat } from "@/features/workspace/model/chats";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { offerSettleUndo } from "@/features/workspace/model/settle-undo";
import {
  sendThreadSettlement,
  setDeviceSettle,
  threadSettledNow,
  useArchivedSettled,
} from "@/features/workspace/model/thread-settlement";
import { haptics } from "@/shared/lib/haptics";
import { currentText } from "@/shared/lib/text";

/** The chat that a settle moves. */
export type SettleTarget = Pick<AgentChat, "id" | "changedAt" | "snoozedUntil"> & {
  agent: { id: string; serverId: string };
  /** Null for the agent's own chat. */
  task: { state: string } | null;
};

function refused(key: MobileTextKey) {
  return (error: unknown) => {
    void haptics.notification("error");
    const text = currentText();
    showFailureAlert(error, "agent", text.t(key), text.errorMessage(error, text.t("mobile.agent.menu.actionFailed")));
  };
}

/**
 * Settles one chat or brings it back, each with an undo.
 * - A host with `thread-settlement-v1` keeps the settle for every device of the user. The chat stays
 *   unread until the undo ends, so an undo gives back the unread chat too.
 * - An older host keeps no settle. There, a settle archives a side thread. The agent's own chat gets a
 *   settle of this phone, which counts until the chat changes, and is marked read.
 */
export function useSettleChat(): { settle: (chat: SettleTarget) => void; restore: (chat: SettleTarget) => void } {
  const queryScope = useQueryScope();
  const queryClient = useQueryClient();
  const workspace = useMobileWorkspaceReader();
  const archivedSettled = useArchivedSettled();
  return useMemo(() => {
    const patch = (chat: SettleTarget, change: Omit<ThreadSettlementPatch, "agentId" | "threadId">) =>
      sendThreadSettlement(chat.agent.serverId, [{ agentId: chat.agent.id, threadId: chat.id, ...change }]);
    // The host can be ahead of the clock of the phone: a settle is never older than the chat that it settles.
    const settlePatch = (chat: SettleTarget) =>
      patch(chat, { settledAt: Math.max(Date.now(), chat.changedAt), reopenedAt: null, snoozed: null });
    const restorePatch = (chat: SettleTarget) => {
      const now = Date.now();
      return patch(chat, {
        settledAt: null,
        reopenedAt: now,
        ...(chat.snoozedUntil && chat.snoozedUntil > now ? { snoozed: { at: now, until: chat.snoozedUntil } } : {}),
      });
    };
    const control = (chat: SettleTarget, action: "close" | "reopen") =>
      workspace()
        .controlAgentTask(action, { agentId: chat.agent.id, taskId: chat.id }, chat.agent.serverId)
        .catch(
          refused(action === "close" ? "mobile.server.threads.error.close" : "mobile.server.threads.error.reopen"),
        );

    const markRead = async (chat: SettleTarget) => {
      const { id: agentId, serverId } = chat.agent;
      if (!chat.task) return workspace().settleAgentChats(serverId, [agentId]);
      if (!workspace().canReadThreads(serverId)) return;
      const taskId = chat.id;
      const thread = await workspace().loadAgentTaskConversation({ agentId, taskId }, serverId);
      const throughMessageId = thread.messages.at(-1)?.id;
      if (throughMessageId) await workspace().markAgentThreadRead({ agentId, taskId, throughMessageId }, serverId);
      await queryClient.invalidateQueries({ queryKey: queryKeys.agentThreadReads(queryScope, serverId, agentId) });
    };
    const commit = (chat: SettleTarget) => () => {
      // New work woke the chat after the settle: its answer stays unread.
      if (threadSettledNow(chat.agent.serverId, chat.agent.id, chat.id) !== "user") return;
      // The settle is done. A mark that does not land leaves only an unread count on another device.
      void markRead(chat).catch(() => undefined);
    };

    const settleNow = (chat: SettleTarget) => {
      if (settlePatch(chat)) return true;
      if (chat.task) void control(chat, "close");
      else {
        setDeviceSettle(chat.agent.serverId, chat.agent.id, chat.id, Math.max(Date.now(), chat.changedAt));
        void markRead(chat).catch(refused("mobile.agent.list.settleFailed"));
      }
      return false;
    };
    const restoreNow = (chat: SettleTarget, wasClosed: boolean) => {
      const { id: agentId, serverId } = chat.agent;
      const sent = restorePatch(chat);
      // Only a host where archived and settled are one state restores an archived thread on the unsettle.
      if (wasClosed && !(sent && archivedSettled(serverId))) void control(chat, "reopen");
      else if (!sent && !chat.task) {
        setDeviceSettle(serverId, agentId, chat.id, null);
        workspace().markAgentUnread(agentId, serverId);
      }
    };
    return {
      settle: (chat) => {
        void haptics.selection();
        const kept = settleNow(chat);
        offerSettleUndo({
          action: "settled",
          undo: () => restoreNow(chat, !kept && chat.task !== null),
          ...(kept ? { commit: commit(chat) } : {}),
        });
      },
      restore: (chat) => {
        void haptics.selection();
        const wasClosed = chat.task?.state === "closed";
        restoreNow(chat, wasClosed);
        offerSettleUndo({
          action: "restored",
          undo: () => {
            // A host that keeps archived and settled apart got a reopen: the undo archives the thread again.
            if (settleNow(chat) && wasClosed && !archivedSettled(chat.agent.serverId)) void control(chat, "close");
          },
        });
      },
    };
  }, [archivedSettled, queryClient, queryScope, workspace]);
}
