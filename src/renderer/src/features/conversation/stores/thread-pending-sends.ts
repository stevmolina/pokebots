import { uniqueAttachmentName } from "@pokebots/contracts/attachment-files";
import { rewriteAttachmentReferences } from "@pokebots/contracts/attachment-references";
import type { QueueDelivery } from "@pokebots/contracts/ipc";
import type { AgentMessage } from "@pokebots/ui/data";
import type { AgentThreadPendingSends } from "@pokebots/ui/features/conversation/threads/AgentThreadView";
import { createEffect, createMemo } from "solid-js";
import { pendingSendMessage } from "./pending-send-message";
import {
  PENDING_SEND_ID_PREFIX,
  type PendingSend,
  type PendingSendStore,
  pendingSendRetrySafe,
} from "./pending-send-store";

export interface ThreadPendingViewOptions {
  pendingSends: PendingSendStore;
  draftKey: () => string | undefined;
  hostMessages: () => readonly AgentMessage[];
  queuedDeliveries: () => readonly QueueDelivery[];
  canEdit: () => boolean;
  /** The server of the thread, named on a message that waits for it. */
  serverName?: (() => string | undefined) | undefined;
  onRetry: (key: string, clientMessageId: string) => void;
  onEdit: (key: string, clientMessageId: string) => void;
  onDismiss: (key: string, clientMessageId: string) => void;
}

/** Ignore the new file ids the host assigns when it saves a draft. */
function storedTextKey(value: string, names?: ReadonlyMap<string, string>): string {
  return rewriteAttachmentReferences(value, (reference) => ({
    attachmentId: "stored",
    name: names?.get(reference.attachmentId) ?? reference.name,
  })).trim();
}

/** Joined servers return no first message id. Match the text and files as the host saved them. */
function sendMatchesStored(
  send: PendingSend,
  body: string,
  attachments: readonly { name: string }[] | undefined,
): boolean {
  const actual = attachments?.map((file) => file.name).sort();
  const files = send.draft.attachments;
  if (actual && actual.length !== files.length) return false;
  const stored = storedTextKey(body);
  const matches = (names: string[], byId?: ReadonlyMap<string, string>) =>
    storedTextKey(send.text, byId) === stored &&
    (!actual || names.sort().every((name, index) => name === actual[index]));

  // A queue can still show the draft names. A transfer renames repeats, including inline references.
  if (matches(files.map((file) => file.name))) return true;
  if (files.length < 2) return false;
  const used = new Set<string>();
  const byId = new Map(files.map((file) => [file.id, uniqueAttachmentName(file.name, used)]));
  return matches([...byId.values()], byId);
}

/**
 * Merges a side thread's host messages with its optimistic pending sends and manages zero-flicker
 * handoff when the host transcript or queue catches up.
 */
export function createThreadPendingView(options: ThreadPendingViewOptions) {
  const currentSends = createMemo(() => options.pendingSends.list(options.draftKey()));

  // Snapshot of host message ids already present when each send first appears, so content-fallback
  // matching (used when a host accepts a send without returning a delivery id, e.g. startTask) never
  // claims an older identical user message.
  const hostIdsBefore = new Map<string, ReadonlySet<string>>();
  // Snapshot of queued user deliveries present when each queued send starts, matching main chat.
  const deliveriesBefore = new Map<string, ReadonlySet<string>>();

  const contentMatchedHostIds = createMemo((): ReadonlyMap<string, string> => {
    const sends = currentSends();
    const activeIds = new Set(sends.map((send) => send.clientMessageId));
    for (const id of hostIdsBefore.keys()) {
      if (!activeIds.has(id)) hostIdsBefore.delete(id);
    }
    const hostMessages = options.hostMessages();
    const hostIdSet = new Set(hostMessages.map((message) => message.id));
    for (const send of sends) {
      if (!hostIdsBefore.has(send.clientMessageId)) {
        // Record existing host ids on the first observation while the send is still in flight.
        // If a send is already `sent` when first observed (e.g. moved from DRAFT_THREAD_ID to a
        // brand-new task whose transcript just arrived), allow matching against the new thread's rows.
        hostIdsBefore.set(send.clientMessageId, send.state === "sent" ? new Set<string>() : hostIdSet);
      }
    }
    const matches = new Map<string, string>();
    const claimedHostIds = new Set<string>();
    const fallbackSends = sends.filter((send) => send.state === "sent" && !send.messageId);
    if (fallbackSends.length === 0) return matches;
    const userMessages = hostMessages.filter((message) => message.author === "you");
    for (const send of fallbackSends) {
      const before = hostIdsBefore.get(send.clientMessageId) ?? new Set<string>();
      const match = userMessages.find(
        (message) =>
          !before.has(message.id) &&
          !claimedHostIds.has(message.id) &&
          sendMatchesStored(send, message.body, message.attachments),
      );
      if (!match) continue;
      matches.set(send.clientMessageId, match.id);
      claimedHostIds.add(match.id);
    }
    return matches;
  });

  const resolvedHostId = (send: PendingSend): string | null => {
    if (send.messageId) return send.messageId;
    return contentMatchedHostIds().get(send.clientMessageId) ?? null;
  };

  const drawnHostIds = createMemo(() => {
    const sends = currentSends();
    if (!sends.some((send) => resolvedHostId(send) !== null)) return new Set<string>();
    return new Set([
      ...options.hostMessages().map((message) => message.id),
      ...options.queuedDeliveries().map((delivery) => delivery.id),
    ]);
  });

  const queuedSendIds = createMemo((): ReadonlySet<string> => {
    const found = new Set<string>();
    const waiting = currentSends().filter((send) => send.queued && send.state === "sending");
    for (const id of deliveriesBefore.keys()) {
      if (!waiting.some((send) => send.clientMessageId === id)) deliveriesBefore.delete(id);
    }
    if (waiting.length === 0) return found;
    const deliveries = options.queuedDeliveries().filter((delivery) => delivery.sender.kind === "user");
    const taken = new Set<string>();
    for (const send of waiting) {
      const before = deliveriesBefore.get(send.clientMessageId);
      if (!before) {
        deliveriesBefore.set(send.clientMessageId, new Set(deliveries.map((delivery) => delivery.id)));
        continue;
      }
      const match = deliveries.find(
        (delivery) =>
          !before.has(delivery.id) &&
          !taken.has(delivery.id) &&
          sendMatchesStored(send, delivery.text, delivery.attachments),
      );
      if (!match) continue;
      found.add(send.clientMessageId);
      taken.add(match.id);
    }
    return found;
  });

  const pendingMessages = createMemo((): AgentMessage[] => {
    const queuedIds = queuedSendIds();
    const drawn = drawnHostIds();
    return currentSends()
      .filter((send) => {
        const messageId = resolvedHostId(send);
        return !(messageId && drawn.has(messageId));
      })
      .filter((send) => !send.queued || send.state === "failed" || (send.late && !queuedIds.has(send.clientMessageId)))
      .map(pendingSendMessage);
  });

  /** Host messages followed by any unsettled visible pending rows. */
  const messages = createMemo((): readonly AgentMessage[] => {
    const pending = pendingMessages();
    const host = options.hostMessages();
    return pending.length ? [...host, ...pending] : host;
  });

  /**
   * Maps each settled host message id back to its pending row key so `<For keyed>` keeps the
   * same DOM element mounted during handoff (zero flicker, zero re-animation).
   */
  const handedOverRowKeys = createMemo<{ key: string | undefined; map: ReadonlyMap<string, string> }>((previous) => {
    const key = options.draftKey();
    const base = previous && previous.key === key ? previous.map : new Map<string, string>();
    const usedKeys = new Set(base.values());
    const added = currentSends().flatMap((send) => {
      const hostId = resolvedHostId(send);
      const rowKey = `${PENDING_SEND_ID_PREFIX}${send.clientMessageId}`;
      if (!hostId || base.has(hostId) || usedKeys.has(rowKey)) return [];
      usedKeys.add(rowKey);
      return [[hostId, rowKey] as const];
    });
    if (added.length === 0) return previous && previous.key === key ? previous : { key, map: base };
    return { key, map: new Map([...base, ...added]) };
  });

  // Settle any sent pending rows once the host message is drawn in the transcript or queue.
  createEffect(
    () => ({
      key: options.draftKey(),
      sent: currentSends().some((send) => send.state === "sent"),
      drawn: drawnHostIds(),
      matchedClientIds: new Set(contentMatchedHostIds().keys()),
    }),
    ({ key, sent, drawn, matchedClientIds }) => {
      if (key && sent) options.pendingSends.settle(key, drawn, matchedClientIds);
    },
  );

  const pendingSendFor = (messageId: string): PendingSend | undefined =>
    messageId.startsWith(PENDING_SEND_ID_PREFIX)
      ? currentSends().find((send) => `${PENDING_SEND_ID_PREFIX}${send.clientMessageId}` === messageId)
      : undefined;

  const pendingSendsView: AgentThreadPendingSends = {
    status: (messageId) => {
      const send = pendingSendFor(messageId);
      if (!send || send.state === "sent") return undefined;
      return {
        state: send.state,
        error: send.error,
        errorReference: send.errorReference,
        retrySafe: pendingSendRetrySafe(send),
        deliveryUnconfirmed: send.deliveryUnconfirmed,
        clientMessageId: send.clientMessageId,
      };
    },
    rowKey: (message) => handedOverRowKeys().map.get(message.id) ?? message.id,
    get serverName() {
      return options.serverName?.();
    },
    get canEdit() {
      return options.canEdit();
    },
    onRetry: (clientMessageId) => {
      const key = options.draftKey();
      if (key) options.onRetry(key, clientMessageId);
    },
    onEdit: (clientMessageId) => {
      const key = options.draftKey();
      if (key) options.onEdit(key, clientMessageId);
    },
    onDismiss: (clientMessageId) => {
      const key = options.draftKey();
      if (key) options.onDismiss(key, clientMessageId);
    },
  };

  return {
    messages,
    pendingMessages,
    handedOverRowKeys: () => handedOverRowKeys().map,
    pendingSends: pendingSendsView,
  };
}
