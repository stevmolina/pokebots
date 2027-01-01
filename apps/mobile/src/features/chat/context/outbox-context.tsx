import { AUTO_MACHINE_ID, HOME_MACHINE_ID } from "@pokebots/contracts/ipc";
import { classifyFailure } from "@pokebots/telemetry";
import { useQueryClient } from "@tanstack/react-query";
import * as Crypto from "expo-crypto";
import {
  createContext,
  type PropsWithChildren,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { Alert } from "react-native";
import { currentMachineId, runOnOf } from "@/features/agents/model/run-on";
import { reportMobileNotification } from "@/features/analytics/failure-reports";
import { useMobileSession, useQueryScope } from "@/features/auth/context/mobile-session-context";
import { ChannelHistoryRefreshError } from "@/features/channels/model/channel-store";
import { deliverAgentTaskMessage } from "@/features/servers/model/send-task-message";
import { donateShareTarget } from "@/features/share/model/share-extension";
import {
  useMobileWorkspaceReader,
  useMobileWorkspaceSelector,
} from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { addStartedTask } from "@/features/workspace/model/task-cache";
import { withUploadCancel } from "@/features/workspace/model/upload-cancels";
import type { MobileWorkspaceContextValue } from "@/features/workspace/model/workspace-types";
import { currentText } from "@/shared/lib/text";
import { pendingSendServers, setBackgroundSendServers } from "../model/background-send";
import { useTaskComposerDrafts } from "../model/composer-drafts";
import { draftMachineId, draftRunOn, setDraftRunOn } from "../model/draft-run-on";
import { draftThreadRuntime, setDraftThreadRuntime } from "../model/draft-thread-runtime";
import { type OutboxMessage, pendingLocalSessions, queuedTaskRunOn } from "../model/outbox";
import { createOutboxFiles } from "../model/outbox-files";
import {
  type OutboxDelivery,
  type OutboxDeliveryResult,
  type OutboxSnapshot,
  OutboxStore,
} from "../model/outbox-store";
import { ChatUploadCancelledError, uploadChatAttachments } from "../model/upload-chat-attachments";
import { noteSendReceipt } from "../model/visible-timing";

const OutboxContext = createContext<{ chat: OutboxStore; task: OutboxStore } | null>(null);
const NO_SERVERS: ReadonlySet<string> = new Set();

interface AccountOutbox {
  store: OutboxStore;
  delivery: { current: ((message: OutboxMessage, delivery: OutboxDelivery) => Promise<OutboxDeliveryResult>) | null };
}

// One outbox per account for the whole run. A sign-out and a sign-in to the same account use it
// again: a second store would read the same file while the first one still writes it.
const accountOutboxes = new Map<string, AccountOutbox>();

function createAccountOutbox(scope: string | null, kind: "chat" | "task"): AccountOutbox {
  const delivery: AccountOutbox["delivery"] = { current: null };
  const store = new OutboxStore({
    storage: scope ? createOutboxFiles(scope, kind === "task" ? "task-outbox" : "outbox") : null,
    deliver: async (message, controls) => {
      if (!delivery.current) throw new Error(currentText().t("mobile.workspace.error.transportNotReady"));
      const result = await delivery.current(message, controls);
      noteSendReceipt(message.clientMessageId);
      return result;
    },
    describeError: (error) => {
      const { t, errorMessage } = currentText();
      return errorMessage(error, t("mobile.chat.outbox.failed"));
    },
    reportFailure: (error) => reportMobileNotification({ code: classifyFailure(error) }, "turn", "banner"),
    randomId: Crypto.randomUUID,
  });
  return { store, delivery };
}

function accountOutbox(scope: string | null, kind: "chat" | "task"): AccountOutbox {
  // Signed out: nothing to keep, and nothing to send.
  if (!scope) return createAccountOutbox(null, kind);
  const key = JSON.stringify([scope, kind]);
  let outbox = accountOutboxes.get(key);
  if (!outbox) {
    outbox = createAccountOutbox(scope, kind);
    accountOutboxes.set(key, outbox);
  }
  return outbox;
}

/**
 * The messages of this account that wait for their server. It sends them while the app runs, in any
 * screen, and the phone keeps them over a restart.
 */
export function OutboxProvider({ children }: PropsWithChildren) {
  // The provider reads the workspace when it sends, so a message for an agent does not render the app again.
  const readWorkspace = useMobileWorkspaceReader();
  const { session } = useMobileSession();
  const queryClient = useQueryClient();
  const queryScope = useQueryScope();
  // An older mobile bundle can still read its chat queue after a rollback.
  const [accounts] = useState(() => {
    const scope = session ? `${session.apiUrl}:${session.user.id}` : null;
    return { chat: accountOutbox(scope, "chat"), task: accountOutbox(scope, "task") };
  });
  const stores = useMemo(() => ({ chat: accounts.chat.store, task: accounts.task.store }), [accounts]);
  const onlineKey = useMobileWorkspaceSelector((workspace) =>
    workspace.servers
      .filter((server) => server.state === "online")
      .map((server) => server.id)
      .sort()
      .join("\n"),
  );
  const online = useMemo(() => new Set(onlineKey ? onlineKey.split("\n") : []), [onlineKey]);
  useEffect(() => {
    const syncChat = () => setBackgroundSendServers("chat", pendingSendServers(stores.chat.snapshot()));
    const syncTask = () => setBackgroundSendServers("task", pendingSendServers(stores.task.snapshot()));
    const unsubChat = stores.chat.subscribe(syncChat);
    const unsubTask = stores.task.subscribe(syncTask);
    syncChat();
    syncTask();
    void stores.chat.load();
    void stores.task.load();
    return () => {
      unsubChat();
      unsubTask();
      setBackgroundSendServers("chat", NO_SERVERS);
      setBackgroundSendServers("task", NO_SERVERS);
      stores.chat.setOnline(NO_SERVERS);
      stores.task.setOnline(NO_SERVERS);
    };
  }, [stores]);
  // An in-flight send keeps the workspace that started it.
  useEffect(() => {
    const deliver = (message: OutboxMessage, controls: OutboxDelivery) =>
      deliverOutboxMessage(readWorkspace(), message, controls, queryClient, queryScope);
    for (const account of Object.values(accounts)) {
      account.delivery.current = deliver;
      account.store.setOnline(online);
    }
    return () => {
      for (const account of Object.values(accounts)) account.delivery.current = null;
    };
  }, [accounts, readWorkspace, queryClient, queryScope, online]);
  return <OutboxContext value={stores}>{children}</OutboxContext>;
}

export function useOutbox(kind: "chat" | "task" = "chat"): { store: OutboxStore; snapshot: OutboxSnapshot } {
  const store = useContext(OutboxContext)?.[kind];
  if (!store) throw new Error("OutboxProvider is missing.");
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot);
  return { store, snapshot };
}

/** The saved draft choice remains visible when the app restarts while the first send is queued. */
export function useQueuedTaskRunOn(
  serverId: string,
  agentId: string,
  isDraft: boolean,
  localId?: string,
): string | undefined {
  const store = useContext(OutboxContext)?.task;
  if (!store) throw new Error("OutboxProvider is missing.");
  return useSyncExternalStore(store.subscribe, () =>
    isDraft ? queuedTaskRunOn(store.snapshot().messages, serverId, agentId, localId) : undefined,
  );
}

/** New sessions this account still has on this phone, from its own outbox and composer. */
export function usePendingLocalSessions(serverId: string, agentId: string): { id: string; title: string }[] {
  const store = useContext(OutboxContext)?.task;
  if (!store) throw new Error("OutboxProvider is missing.");
  const messages = useSyncExternalStore(store.subscribe, () => store.snapshot().messages);
  const drafts = useTaskComposerDrafts(serverId, agentId);
  return useMemo(
    () => pendingLocalSessions(messages, drafts, serverId, agentId),
    [messages, drafts, serverId, agentId],
  );
}

/**
 * A manual send to a session whose runner went offline offers one confirmed move
 * home, then sends there. Nothing moves without the tap, and a cancel keeps the
 * message queued with its error.
 */
async function sendWithHomeFallback<T>(args: {
  workspace: MobileWorkspaceContextValue;
  serverId: string;
  agentId: string;
  taskId: string | null;
  delivery: OutboxDelivery;
  send: () => Promise<T>;
}): Promise<T> {
  const { workspace, serverId, agentId, taskId, delivery, send } = args;
  // Hosts without placement keep the existing send. Check before sending: a failed
  // send may already have stored the message, so a move after a failure could send twice.
  if (!workspace.canChooseSessionMachine(serverId)) return send();
  if (delivery.cancelled()) throw new ChatUploadCancelledError();
  const placed = await Promise.all([
    workspace.loadSessionMachines(agentId, serverId),
    workspace.loadSessionPlacements(agentId, serverId),
  ]).catch(() => null);
  if (delivery.cancelled()) throw new ChatUploadCancelledError();
  if (!placed) return send();
  const machineId = currentMachineId(placed[1], taskId);
  const runOn = runOnOf(machineId);
  if (!runOn || runOn === AUTO_MACHINE_ID) return send();
  const machine = placed[0].machines.find((candidate) => candidate.id === runOn);
  if (machine?.online) return send();
  if (delivery.cancelled()) throw new ChatUploadCancelledError();
  const { t } = currentText();
  const title = machine
    ? t("mobile.agent.runOn.offlineSendTitle", { machine: machine.name })
    : t("mobile.agent.runOn.removedSendTitle");
  const confirmed = await new Promise<boolean>((resolve) => {
    Alert.alert(
      title,
      t("mobile.agent.runOn.sendOnHomeBody"),
      [
        { text: t("common.cancel"), style: "cancel", onPress: () => resolve(false) },
        { text: t("mobile.agent.runOn.sendOnHome"), onPress: () => resolve(true) },
      ],
      { onDismiss: () => resolve(false) },
    );
  });
  // Cancel or dismissal keeps the message queued with its draft: never send, never auto-retry.
  if (!confirmed || delivery.cancelled()) throw new ChatUploadCancelledError();
  const rechecked = await Promise.all([
    workspace.loadSessionMachines(agentId, serverId),
    workspace.loadSessionPlacements(agentId, serverId),
  ]).catch(() => null);
  if (!rechecked || currentMachineId(rechecked[1], taskId) !== machineId || delivery.cancelled())
    throw new ChatUploadCancelledError();
  await workspace.updateSessionPlacement({ agentId, taskId, runOn: null }, serverId);
  if (delivery.cancelled()) throw new ChatUploadCancelledError();
  return send();
}

async function deliverOutboxMessage(
  workspace: MobileWorkspaceContextValue,
  message: OutboxMessage,
  delivery: OutboxDelivery,
  queryClient: ReturnType<typeof useQueryClient>,
  scope: ReturnType<typeof useQueryScope>,
): Promise<OutboxDeliveryResult> {
  const { target } = message;
  if (target.kind === "task") return deliverTaskMessage(workspace, message, target, delivery, queryClient, scope);
  const control = { cancelled: delivery.cancelled, progress: delivery.progress, fileProgress: delivery.fileProgress };
  if (target.kind === "agent") {
    const repeatSafe = workspace.canRetryMessage(target.serverId);
    const sendNow = () =>
      uploadChatAttachments(delivery.files, {
        ...control,
        upload: (file, onProgress) =>
          withUploadCancel(file, delivery.cancelled, () =>
            workspace.uploadAttachment(target.agentId, file, target.serverId, onProgress),
          ),
        discard: (id) => workspace.discardAttachment(target.agentId, id, target.serverId),
        send: async (ids) => {
          await delivery.beforeStore(repeatSafe);
          return workspace.sendMessage(
            target.agentId,
            message.text,
            ids,
            message.replyToMessageId,
            target.serverId,
            repeatSafe ? message.clientMessageId : undefined,
            message.createArtifact,
            message.busy,
          );
        },
      });
    // Only a manual send asks: an automatic retry keeps the session where it is.
    const messageId =
      message.firstAttemptAt === null
        ? await sendWithHomeFallback({
            workspace,
            serverId: target.serverId,
            agentId: target.agentId,
            taskId: null,
            delivery,
            send: sendNow,
          })
        : await sendNow();
    const agent = workspace.agents.find((item) => item.serverId === target.serverId && item.id === target.agentId);
    if (agent) donateShareTarget(agent.serverId, agent.id, agent.name);
    return { messageId };
  }
  const { channelStore } = workspace;
  await uploadChatAttachments(delivery.files, {
    ...control,
    upload: (file, onProgress) => channelStore.upload(target.serverId, file, onProgress),
    discard: (id) => channelStore.discard(target.serverId, id),
    send: async (ids) => {
      // The host keeps the receipt of a channel operation with the channel, so a repeat is always safe.
      await delivery.beforeStore(true);
      try {
        await channelStore.command(
          target.serverId,
          {
            type: "send",
            // The outbox id, so a repeat after a lost answer stores the message once.
            operationId: message.clientMessageId,
            channelId: target.channelId,
            text: message.text,
            // The member that the message names at its start, as the person saw the channel.
            recipientAgentId: target.recipientAgentId,
            replyToMessageId: message.replyToMessageId,
            attachmentDraftIds: ids,
            ...(target.threadRootId === undefined ? {} : { threadRootId: target.threadRootId }),
          },
          { waitForRefresh: true },
        );
      } catch (error) {
        // The host stored the message. The next channel read shows it, so a failed read is not a
        // failed send, and its drafts must not be discarded.
        if (!(error instanceof ChannelHistoryRefreshError)) throw error;
      }
      return "";
    },
  });
  return { messageId: null };
}

async function deliverTaskMessage(
  workspace: MobileWorkspaceContextValue,
  message: OutboxMessage,
  target: Extract<OutboxMessage["target"], { kind: "task" }>,
  delivery: OutboxDelivery,
  queryClient: ReturnType<typeof useQueryClient>,
  scope: ReturnType<typeof useQueryScope>,
): Promise<OutboxDeliveryResult> {
  const { serverId, agentId, taskId } = target;
  // Task start receipts were added after the message retry capability. Older hosts can start twice.
  const repeatSafe = taskId !== null && workspace.canRetryMessage(serverId);
  const send = () =>
    uploadChatAttachments(delivery.files, {
      cancelled: delivery.cancelled,
      progress: delivery.progress,
      fileProgress: delivery.fileProgress,
      upload: (file, onProgress) =>
        withUploadCancel(file, delivery.cancelled, () =>
          workspace.uploadAttachment(agentId, file, serverId, onProgress),
        ),
      discard: (id) => workspace.discardAttachment(agentId, id, serverId),
      send: async (attachmentDraftIds) => {
        await delivery.beforeStore(repeatSafe);
        const input = { agentId, text: message.text, attachmentDraftIds, clientMessageId: message.clientMessageId };
        if (taskId === null) {
          // A model picked for this new thread goes with its start, on a host that keeps it.
          const runtime = target.localId
            ? target.runtime
            : workspace.canSetThreadRuntime(serverId)
              ? draftThreadRuntime(serverId, agentId)
              : undefined;
          const pick = target.runOn ?? HOME_MACHINE_ID;
          // Null is a chosen home. A message with no saved choice, or a host without Auto, names no machine.
          const runOn =
            !runtime?.providerAccountId && workspace.canChooseSessionMachine(serverId)
              ? runOnOf(draftMachineId(pick, workspace.canAutoPlaceSession(serverId)))
              : null;
          const names =
            runOn !== null ||
            (target.runOn === HOME_MACHINE_ID &&
              !runtime?.providerAccountId &&
              workspace.canChooseSessionMachine(serverId) &&
              workspace.canAutoPlaceSession(serverId));
          const task = await workspace.startAgentTask(
            { ...input, ...(runtime ? { runtime } : {}), ...(names ? { runOn } : {}) },
            serverId,
          );
          if (!target.localId && runtime) setDraftThreadRuntime(serverId, agentId, null);
          if (draftRunOn(serverId, agentId, target.localId) === pick)
            setDraftRunOn(serverId, agentId, null, target.localId);
          addStartedTask(queryClient, scope, serverId, task);
          return { messageId: task.id };
        }
        const receipt = await workspace.sendAgentTaskMessage(
          { ...input, taskId, ...(message.busy === "queue" ? { queueOnly: true } : {}) },
          serverId,
        );
        const queued = receipt.deliveries.find((item) => item.status === "queued");
        if (message.busy === "steer" && target.expectedTurnId && queued)
          await workspace
            .changeQueue(agentId, serverId, "steer", { deliveryId: queued.id, expectedTurnId: target.expectedTurnId })
            .catch(() => undefined);
        const messageId = receipt.deliveries[0]?.id ?? receipt.messageId;
        void queryClient.invalidateQueries({ queryKey: queryKeys.agentTaskConversation(scope, serverId, taskId) });
        return { messageId: messageId || null };
      },
    });
  if (taskId === null) return send();
  const run = () =>
    deliverAgentTaskMessage({
      closed: target.reopen && message.firstAttemptAt === null,
      reopen: () => workspace.controlAgentTask("reopen", { agentId, taskId }, serverId),
      send,
    });
  // Only a manual send asks: an automatic retry keeps the session where it is.
  if (message.firstAttemptAt !== null) return run();
  return sendWithHomeFallback({ workspace, serverId, agentId, taskId, delivery, send: run });
}
