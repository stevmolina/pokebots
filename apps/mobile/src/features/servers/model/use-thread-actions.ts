import type { AgentTask, AgentTasksSnapshot } from "@pokebots/contracts/ipc";
import type { MobileTextKey } from "@pokebots/i18n/mobile";
import { isInternalTask } from "@pokebots/team-client/chat-lineage";
import type { ChatState } from "@pokebots/team-client/chat-state";
import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Alert } from "react-native";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { useSettleChat } from "@/features/workspace/components/use-settle-chat";
import {
  useMobileWorkspaceActions,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { useThreadSettled } from "@/features/workspace/model/thread-settlement";
import type { MenuAction } from "@/shared/components/menu-view";
import { haptics } from "@/shared/lib/haptics";
import { currentText, useText } from "@/shared/lib/text";

type ControlAction = "stop" | "close" | "reopen";
export type ThreadAction = ControlAction | "promote" | "rename" | "delete";

const CONTROL_TEXT = {
  stop: { label: "mobile.server.threads.stop", icon: "stop.circle" },
  close: { label: "mobile.server.threads.close", icon: "archivebox" },
  reopen: { label: "mobile.server.threads.reopen", icon: "arrow.clockwise" },
} as const satisfies Record<ControlAction, { label: MobileTextKey; icon: string }>;

/** A turn runs or waits in the thread. As on desktop, the person stops it before a delete. */
const threadBusy = (task: AgentTask) => task.state === "running" || task.state === "queued";

/**
 * As on desktop: a running or waiting thread can stop, another open thread can settle, and a settled or
 * archived one can restore. `settled` is true for an open thread that the person or the host settled.
 */
function controlAction(task: AgentTask, settled: boolean): ControlAction {
  if (threadBusy(task)) return "stop";
  return task.state === "closed" || settled ? "reopen" : "close";
}

const isThreadAction = (id: string): id is ThreadAction =>
  id === "stop" || id === "close" || id === "reopen" || id === "promote" || id === "rename" || id === "delete";

/**
 * The actions of a thread, for its ⋯ menu and the long press on its row: stop, archive or restore,
 * and rename and delete on a host with `agent-threads-v1`. A delete asks first, because it removes
 * the thread for good. `onDeleted` runs after the host deleted the thread.
 */
export function useThreadActions(
  serverId: string | ((task: AgentTask) => string),
  onDeleted?: (task: AgentTask) => void,
) {
  const { t } = useText();
  const queryScope = useQueryScope();
  const queryClient = useQueryClient();
  // Only what the menu needs, so a change elsewhere in the workspace does not render the thread list again.
  const { controlAgentTask, deleteAgentThread, promoteAgentThread } = useMobileWorkspaceActions();
  const [acting, setActing] = useState<ReadonlySet<string>>(() => new Set());
  const canEditThreads = useMobileWorkspaceSelector((workspace) => workspace.canEditThreads);
  const canPromoteThreads = useMobileWorkspaceSelector((workspace) => workspace.canPromoteThreads);
  const settledBy = useThreadSettled();
  const { settle, restore } = useSettleChat();
  const resolveServer = useCallback(
    (task: AgentTask) => (typeof serverId === "function" ? serverId(task) : serverId),
    [serverId],
  );
  // The same task id can exist on two servers, so a request in flight is keyed by both.
  const requestKey = useCallback((task: AgentTask) => `${resolveServer(task)}:${task.id}`, [resolveServer]);

  // The threads with a request on the way. The ref answers at once; the state draws the menu.
  const pending = useRef(new Set<string>());
  const track = useCallback(
    async (task: AgentTask, error: MobileTextKey, run: () => Promise<void>) => {
      const key = requestKey(task);
      if (pending.current.has(key)) return false;
      pending.current.add(key);
      setActing(new Set(pending.current));
      try {
        await run();
        return true;
      } catch (cause) {
        void haptics.notification("error");
        const text = currentText();
        const title = text.t(error);
        showFailureAlert(cause, "team", title, text.errorMessage(cause, title));
        return false;
      } finally {
        pending.current.delete(key);
        setActing(new Set(pending.current));
      }
    },
    [requestKey],
  );

  const remove = useCallback(
    async (task: AgentTask) => {
      const taskServer = resolveServer(task);
      const deleted = await track(task, "mobile.chat.threads.error.delete", () =>
        deleteAgentThread({ agentId: task.agentId, taskId: task.id }, taskServer),
      );
      if (!deleted) return;
      queryClient.setQueryData<AgentTasksSnapshot>(
        queryKeys.agentTasks(queryScope, taskServer, task.agentId),
        (stored) => (stored ? { ...stored, tasks: stored.tasks.filter((entry) => entry.id !== task.id) } : stored),
      );
      void haptics.notification("success");
      onDeleted?.(task);
    },
    [track, deleteAgentThread, resolveServer, queryClient, queryScope, onDeleted],
  );

  const promote = useCallback(
    async (task: AgentTask) => {
      const taskServer = resolveServer(task);
      const promoted = await track(task, "mobile.chat.threads.error.promote", () =>
        promoteAgentThread({ agentId: task.agentId, taskId: task.id }, taskServer),
      );
      if (!promoted) return;
      void queryClient.invalidateQueries({ queryKey: queryKeys.agentTasks(queryScope, taskServer, task.agentId) });
      void haptics.notification("success");
    },
    [track, promoteAgentThread, resolveServer, queryClient, queryScope],
  );

  const settled = (task: AgentTask) => settledBy(resolveServer(task), task.agentId, task.id) !== undefined;

  /** `state` is the state of the shared rule, when the caller has it: the row then offers the same action. */
  function menu(task: AgentTask, state?: ChatState): MenuAction[] {
    const control = controlAction(task, state ? state === "settled" : settled(task));
    const busy = acting.has(requestKey(task));
    const editable = canEditThreads(resolveServer(task));
    return [
      {
        id: control,
        title: t(CONTROL_TEXT[control].label),
        image: CONTROL_TEXT[control].icon,
        attributes: { disabled: busy, destructive: control === "stop" },
      },
      ...(isInternalTask(task) && canPromoteThreads(resolveServer(task))
        ? [
            {
              id: "promote",
              title: t("common.delegated.promote"),
              image: "bubble.left.and.bubble.right",
              attributes: { disabled: busy },
            } satisfies MenuAction,
          ]
        : []),
      ...(editable
        ? [
            {
              id: "edit",
              title: "",
              displayInline: true,
              subactions: [
                {
                  id: "rename",
                  title: t("mobile.chat.threads.rename"),
                  image: "pencil",
                  attributes: { disabled: busy },
                },
                {
                  id: "delete",
                  title: t("mobile.chat.threads.delete.action"),
                  image: "trash",
                  attributes: { disabled: busy || threadBusy(task), destructive: true },
                },
              ],
            } satisfies MenuAction,
          ]
        : []),
    ];
  }

  function run(task: AgentTask, id: string) {
    if (!isThreadAction(id)) return;
    const taskServer = resolveServer(task);
    if (id === "rename") {
      router.push({
        pathname: "/thread-rename",
        params: { serverId: taskServer, agentId: task.agentId, taskId: task.id },
      });
      return;
    }
    void haptics.impact("light");
    if (id === "promote") {
      void promote(task);
      return;
    }
    if (id === "close" || id === "reopen") {
      const chat = {
        id: task.id,
        agent: { id: task.agentId, serverId: taskServer },
        task,
        changedAt: Date.parse(task.updatedAt) || 0,
        snoozedUntil: undefined,
      };
      if (id === "close") settle(chat);
      else restore(chat);
      return;
    }
    if (id === "delete") {
      Alert.alert(t("mobile.chat.threads.delete.title"), t("mobile.chat.threads.delete.body"), [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("mobile.chat.threads.delete.action"), style: "destructive", onPress: () => void remove(task) },
      ]);
      return;
    }
    void track(task, "mobile.server.threads.error.stop", () =>
      controlAgentTask("stop", { agentId: task.agentId, taskId: task.id }, taskServer),
    );
  }

  return { menu, run, acting: (task: AgentTask) => acting.has(requestKey(task)) };
}
