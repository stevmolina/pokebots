import { createStore } from "solid-js";
import { isConnectionLoss } from "../../../connection-loss";
import { noteSend, noteSendFailed, noteSendReceipt } from "../../../visible-timing";
import { composerDraftKey } from "../conversation-keys";
import type { ComposerDraft, ConversationTarget, SendMessageResult } from "../conversation-types";

/** A pending row's id. The row has no message actions: the host never stored this id. */
export const PENDING_SEND_ID_PREFIX = "pending:";

/**
 * `offline` waits for its server to connect again. The send goes out once, after that reconnect, and
 * only when the first try did not reach the host, or when the host drops a repeated `clientMessageId`.
 * A failure that the host itself answered never becomes `offline`: that one stays `failed` with its error.
 *
 * `waiting` stands behind an earlier send of the same chat that has not finished, or failed: the
 * host stores messages in the order it receives them, so a later one never overtakes.
 */
type PendingSendState = "waiting" | "offline" | "sending" | "failed" | "sent";

export interface PendingSend {
  clientMessageId: string;
  /** The server that this message is for. `offline` waits for this server alone. Null: not known. */
  serverId: string | null;
  /** What the composer held, for Edit. */
  draft: ComposerDraft;
  /** The text sent, with mentions expanded. */
  text: string;
  createdAt: string;
  state: PendingSendState;
  /** The host's id for the message, once it answered. The pending row stays until that row is drawn. */
  messageId: string | null;
  error: string | null;
  /** The support reference of the failure, so a reason that says little can still be traced. */
  errorReference: string | null;
  /** The host drops a second send with the same `clientMessageId`, so Retry cannot store it twice. */
  retrySafe: boolean;
  /** The host may have stored this message without answering. */
  deliveryUnconfirmed: boolean;
  /**
   * How far the app is in finding out whether a `deliveryUnconfirmed` failure arrived, so the user
   * does not have to look. `reconnecting` waits for the server. `checking` gives the chat a moment to
   * load after the reconnect: a row that the chat then shows is dropped. Null: the check ended and the
   * chat does not show the message, or the row needs no check.
   */
  check: "reconnecting" | "checking" | null;
  /** What the user said, for a voice message: a local draft that Retry sends again and Dismiss discards. */
  voiceRecordingDraftId: string | null;
  /**
   * Sent while the agent worked. The host shows such a message in the queue panel, not in the chat,
   * so the chat shows it only when it fails.
   */
  queued: boolean;
  /**
   * A `queued` send that the host has not answered after a moment. The queue panel cannot show it
   * yet, so the chat does: a message is never out of view while a slow host answers.
   */
  late: boolean;
  /**
   * Sent while the agent was idle, and answered a moment ago. The host queues each message before it
   * starts it, so for a short time the chat keeps this row and the queue panel does not show it.
   */
  starting: boolean;
}

export type DeliverPendingSend = (send: PendingSend) => Promise<SendMessageResult>;

/**
 * A chat or side thread that owns a pending-send queue. Main chat passes a `ConversationTarget`
 * (keyed by `composerDraftKey`); a side thread passes its `threadDraftKey` (which contains a NUL
 * separator and cannot collide with main chat or another side thread).
 */
export type PendingSendTarget = ConversationTarget | string;

function pendingSendKey(target: PendingSendTarget): string {
  return typeof target === "string" ? target : composerDraftKey(target);
}

/**
 * How long Retry stays safe. The host answers a repeated `clientMessageId` for a day after it stored
 * the message; half of that leaves room for a client clock that differs from the host's.
 */
const RETRY_WINDOW_MS = 12 * 60 * 60 * 1000;

/**
 * Failures that prove the request never left this computer: the connection was not up. The send is
 * safe to make once, after the server connects again.
 */
const NOT_SENT_REFERENCES = new Set(["signal/host_unavailable", "transport/connect_failed"]);

/**
 * The link dropped while the host may have been storing the message. Only a host that drops a repeated
 * `clientMessageId` makes a second send safe, so the send waits for the reconnect only then.
 */
const LINK_DROPPED_REFERENCE = "http/503/remote_disconnected";

/**
 * A send that waits for a reconnect that the server list does not show. The server list can lag
 * behind the failure, so a wait that nothing ends in this time becomes a normal failure with Retry.
 */
const OFFLINE_WATCHDOG_MS = 20_000;

/**
 * How often a send that the host stores once goes out again by itself while the server list shows no
 * disconnect. After that it is a normal failure with Retry. A reconnect starts the count again.
 */
const LINK_RETRY_LIMIT = 3;

/**
 * How long the chat may take to load after a reconnect. A lost send that the chat does not show in
 * this time reads as not delivered.
 */
const CHECK_GRACE_MS = 5000;

/** How long a send made while the agent was idle may wait to start before the queue panel shows it. */
const START_GRACE_MS = 3000;

/**
 * How long a send made while the agent works stays out of the chat. A host that answers in this
 * time shows it in the queue panel, so it does not show in the chat for a moment and then move.
 */
const QUEUED_REVEAL_MS = 400;

/** Whether Retry cannot store the message twice: the host drops a repeat, and its window is still open. */
export function pendingSendRetrySafe(send: PendingSend, now = Date.now()): boolean {
  return send.retrySafe && now - Date.parse(send.createdAt) < RETRY_WINDOW_MS;
}

/**
 * Whether a waiting send stands behind an earlier send of its chat that failed or waits for its
 * server, so the user reads it as waiting and not as stuck.
 */
export function pendingSendHeld(queue: readonly PendingSend[], send: PendingSend): boolean {
  if (send.state !== "waiting") return false;
  for (const item of queue) {
    if (item.clientMessageId === send.clientMessageId) return false;
    if (item.state === "failed" || item.state === "offline") return true;
  }
  return false;
}

/**
 * Messages the user sent that the host has not drawn yet, per chat (`composerDraftKey`). They live
 * in memory. A reload restores unconfirmed text as failed, never as waiting.
 */
export function createPendingSendStore(
  options: {
    restored?: Record<string, PendingSend[]> | undefined;
    /** The words and the support reference of a failure that a delivery threw. */
    describeError?: (error: unknown) => { message: string | null; reference: string | null };
    /** How long the chat may take to load after a reconnect. A test sets 0. */
    checkGraceMs?: number;
    /** How long a send waits for a reconnect that the server list does not show. */
    offlineWatchdogMs?: number;
  } = {},
) {
  const offlineWatchdogMs = options.offlineWatchdogMs ?? OFFLINE_WATCHDOG_MS;
  const checkGraceMs = options.checkGraceMs ?? CHECK_GRACE_MS;
  const describeError =
    options.describeError ??
    ((error: unknown) => ({ message: error instanceof Error ? error.message : null, reference: null }));
  // Whether each joined server is connected, from the server list. An unknown server counts as ready.
  const serverReadiness = new Map<string, boolean>();
  const serverGenerations = new Map<string, number>();
  const serverRetrySafe = new Map<string, boolean>();
  const serverReady = (serverId: string | null) => serverId === null || serverReadiness.get(serverId) !== false;

  // The sends themselves. A store write shows on the next flush, and the next send must start from
  // the queue as it is now, so the logic reads this map and the store only draws a copy of it.
  const queues = new Map<string, PendingSend[]>(Object.entries(options.restored ?? {}));
  const [sends, setSends] = createStore<Record<string, PendingSend[]>>(
    Object.fromEntries(Array.from(queues, ([key, rows]) => [key, rows.map((row) => ({ ...row }))])),
  );
  // The send function of each pending message, kept for Retry.
  const deliverers = new Map<string, DeliverPendingSend>();
  /** How often each send went out again with no reconnect in the server list. */
  const linkRetries = new Map<string, number>();

  function publish(key: string): void {
    const queue = (queues.get(key) ?? []).map((send) => ({ ...send }));
    setSends((current) => {
      current[key] = queue;
    });
  }

  const find = (key: string, clientMessageId: string) =>
    queues.get(key)?.find((send) => send.clientMessageId === clientMessageId);

  const locate = (clientMessageId: string): { key: string; send: PendingSend } | undefined => {
    for (const [key, queue] of queues) {
      const send = queue.find((item) => item.clientMessageId === clientMessageId);
      if (send) return { key, send };
    }
    return undefined;
  };

  /** Starts the oldest waiting send of a chat, unless one is in flight or a failure stands before it. */
  function pump(key: string): void {
    const queue = queues.get(key) ?? [];
    if (queue.some((send) => send.state === "sending")) return;
    const next = queue.find((send) => send.state !== "sent");
    const deliver = next ? deliverers.get(next.clientMessageId) : undefined;
    if (next?.state !== "waiting" || !deliver) return;
    // The server is known to be down: keep the message for it, and try nothing.
    if (!serverReady(next.serverId)) {
      next.state = "offline";
      publish(key);
      return;
    }
    const generation = next.serverId ? (serverGenerations.get(next.serverId) ?? 0) : 0;
    if (
      next.deliveryUnconfirmed &&
      (!pendingSendRetrySafe(next) || (next.serverId !== null && serverRetrySafe.get(next.serverId) === false))
    ) {
      next.retrySafe = false;
      next.state = "failed";
      startCheck(next);
      publish(key);
      return;
    }
    next.state = "sending";
    next.error = null;
    next.errorReference = null;
    publish(key);
    void deliver({ ...next })
      .catch((error: unknown) => {
        // An error with no message of its own leaves the reason empty; the status label says enough.
        const details = describeError(error);
        return { error: details.message, reference: details.reference };
      })
      .then((result) => {
        // Dismissed while in flight: nothing is left to update.
        const current = locate(next.clientMessageId);
        if (!current || current.send !== next) return;
        const currentKey = current.key;
        if ("messageId" in result) {
          noteSendReceipt(next.clientMessageId);
          deliverers.delete(next.clientMessageId);
          linkRetries.delete(next.clientMessageId);
          next.state = "sent";
          next.messageId = result.messageId;
          next.starting = !next.queued;
          if (next.starting)
            window.setTimeout(() => {
              const live = locate(next.clientMessageId);
              if (!live || live.send !== next) return;
              next.starting = false;
              publish(live.key);
            }, START_GRACE_MS);
        } else if (
          next.serverId &&
          serverRetrySafe.get(next.serverId) === false &&
          !serverReadiness.has(next.serverId)
        ) {
          next.deliveryUnconfirmed ||= answerLost(next, result.reference ?? null);
          next.state = "failed";
          next.retrySafe = false;
          next.error = result.error;
          next.errorReference = result.reference ?? null;
          startCheck(next);
        } else if (waitsForReconnect(next, result.reference ?? null)) {
          next.deliveryUnconfirmed ||= answerLost(next, result.reference ?? null);
          next.error = result.error;
          next.errorReference = result.reference ?? null;
          const reconnected =
            next.serverId && serverReady(next.serverId) && (serverGenerations.get(next.serverId) ?? 0) !== generation;
          next.state = reconnected ? "waiting" : "offline";
          if (!reconnected) watchOffline(next);
        } else {
          next.deliveryUnconfirmed ||= answerLost(next, result.reference ?? null);
          next.state = "failed";
          next.error = result.error;
          next.errorReference = result.reference ?? null;
          startCheck(next);
        }
        if (next.state === "failed") noteSendFailed(next.clientMessageId);
        publish(currentKey);
        pump(currentKey);
        if (currentKey !== key) pump(key);
      });
  }

  /** Whether the host may have stored the message of a failure without answering. */
  function answerLost(send: PendingSend, reference: string | null): boolean {
    if (reference === LINK_DROPPED_REFERENCE) return true;
    return send.retrySafe && isConnectionLoss(reference) && !NOT_SENT_REFERENCES.has(reference ?? "");
  }

  /** Whether a failure leaves the message safe to send once more after the server connects again. */
  function waitsForReconnect(send: PendingSend, reference: string | null): boolean {
    if (!send.serverId || !reference) return false;
    if (NOT_SENT_REFERENCES.has(reference)) return true;
    return isConnectionLoss(reference) && pendingSendRetrySafe(send);
  }

  /**
   * Ends an `offline` wait that no reconnect ends. A send that the host stores once goes out again, a
   * few times. Then, and for each other send, it becomes a failure with Retry.
   */
  function watchOffline(send: PendingSend): void {
    window.setTimeout(() => {
      const live = locate(send.clientMessageId);
      if (!live || live.send !== send || send.state !== "offline" || !serverReady(send.serverId)) return;
      const retries = linkRetries.get(send.clientMessageId) ?? 0;
      if (pendingSendRetrySafe(send) && retries < LINK_RETRY_LIMIT) {
        linkRetries.set(send.clientMessageId, retries + 1);
        send.state = "waiting";
        publish(live.key);
        pump(live.key);
        return;
      }
      send.state = "failed";
      startCheck(send);
      publish(live.key);
      pump(live.key);
    }, offlineWatchdogMs);
  }

  /**
   * Starts to find out whether a failure whose answer was lost arrived. The row waits for the server,
   * then for the chat to load; the view drops it with `settle` when the chat shows the message.
   */
  function startCheck(send: PendingSend): void {
    if (!send.deliveryUnconfirmed) {
      send.check = null;
      return;
    }
    if (!serverReady(send.serverId)) {
      send.check = "reconnecting";
      return;
    }
    send.check = "checking";
    window.setTimeout(() => {
      const live = locate(send.clientMessageId);
      if (!live || live.send !== send || send.check !== "checking" || !serverReady(send.serverId)) return;
      send.check = null;
      publish(live.key);
    }, checkGraceMs);
  }

  /**
   * Tells the store which joined servers are connected. When a server connects again, each message
   * that waited for it goes out, oldest first and once.
   */
  function syncServers(servers: readonly { id: string; ready: boolean; retrySafe?: boolean }[]): void {
    const ids = new Set(servers.map((server) => server.id));
    for (const id of serverReadiness.keys()) {
      if (ids.has(id)) continue;
      serverReadiness.delete(id);
      serverRetrySafe.set(id, false);
      for (const [key, queue] of queues) {
        for (const send of queue) {
          if (send.serverId === id && (send.state === "offline" || send.state === "waiting")) {
            send.state = "failed";
            send.retrySafe = false;
          }
          // The server is gone, so nothing can check the chat.
          if (send.serverId === id) send.check = null;
        }
        publish(key);
      }
    }
    for (const server of servers) {
      const was = serverReady(server.id);
      serverReadiness.set(server.id, server.ready);
      if (server.retrySafe !== undefined) serverRetrySafe.set(server.id, server.retrySafe);
      if (server.ready && !was) serverGenerations.set(server.id, (serverGenerations.get(server.id) ?? 0) + 1);
      if (!server.ready && was)
        for (const [key, queue] of queues) {
          let paused = false;
          for (const send of queue)
            if (send.serverId === server.id && send.check === "checking") {
              send.check = "reconnecting";
              paused = true;
            }
          if (paused) publish(key);
        }
      if (!server.ready || was) continue;
      for (const [key, queue] of queues) {
        let resumed = false;
        for (const send of queue)
          if (send.state === "offline" && send.serverId === server.id) {
            linkRetries.delete(send.clientMessageId);
            send.state = "waiting";
            resumed = true;
          } else if (send.serverId === server.id && send.check === "reconnecting") {
            startCheck(send);
            resumed = true;
          }
        if (resumed) {
          publish(key);
          pump(key);
        }
      }
    }
  }

  function add(
    target: PendingSendTarget,
    input: Pick<PendingSend, "draft" | "text" | "retrySafe"> &
      Partial<Pick<PendingSend, "voiceRecordingDraftId" | "queued" | "serverId" | "clientMessageId">>,
    deliver: DeliverPendingSend,
  ): void {
    const key = pendingSendKey(target);
    const send: PendingSend = {
      voiceRecordingDraftId: null,
      queued: false,
      serverId: typeof target === "string" ? null : target.serverId,
      clientMessageId: crypto.randomUUID(),
      ...input,
      deliveryUnconfirmed: false,
      check: null,
      starting: false,
      late: false,
      createdAt: new Date().toISOString(),
      state: "waiting",
      messageId: null,
      error: null,
      errorReference: null,
    };
    deliverers.set(send.clientMessageId, deliver);
    queues.set(key, [...(queues.get(key) ?? []), send]);
    if (typeof target !== "string" && target.agentId) noteSend(target.agentId, send.clientMessageId);
    if (send.queued)
      window.setTimeout(() => {
        const live = locate(send.clientMessageId);
        if (!live || live.send !== send || send.state === "sent") return;
        send.late = true;
        publish(live.key);
      }, QUEUED_REVEAL_MS);
    publish(key);
    pump(key);
  }

  /**
   * Sends a failed message again on the user's click: Retry, or Send again after a lost answer. Retry
   * needs a host that drops a repeat, inside its window. A lost answer on any host is sent again only
   * after the check found no copy in the chat: the click is the user's word that the message did not
   * arrive. The `clientMessageId` stays, so a host that drops repeats stores it once.
   */
  function retry(target: PendingSendTarget, clientMessageId: string, restoredDelivery?: DeliverPendingSend): void {
    const key = pendingSendKey(target);
    const send = find(key, clientMessageId);
    if (send?.state !== "failed") return;
    if (!pendingSendRetrySafe(send)) {
      // The host may have forgotten the id, so a plain failure loses Retry.
      send.retrySafe = false;
      if (!send.deliveryUnconfirmed || send.check !== null) {
        publish(key);
        return;
      }
      send.deliveryUnconfirmed = false;
    }
    // After a restart only the current chat can supply its delivery function.
    if (!deliverers.has(clientMessageId)) {
      if (!restoredDelivery) return;
      deliverers.set(clientMessageId, restoredDelivery);
    }
    send.state = "waiting";
    send.check = null;
    send.error = null;
    send.errorReference = null;
    publish(key);
    pump(key);
  }

  /** Drops a failed or offline send, for Edit, Dismiss or Cancel, and lets the sends behind it go. */
  function remove(target: PendingSendTarget, clientMessageId: string, forEdit = false): PendingSend | undefined {
    const key = pendingSendKey(target);
    const send = find(key, clientMessageId);
    if (send?.state !== "failed" && send?.state !== "offline") return undefined;
    if (forEdit && send.deliveryUnconfirmed) return undefined;
    deliverers.delete(clientMessageId);
    linkRetries.delete(clientMessageId);
    queues.set(
      key,
      (queues.get(key) ?? []).filter((item) => item !== send),
    );
    publish(key);
    pump(key);
    return send;
  }

  /**
   * Moves pending sends from one key to another, in their order: when the first message of a new side
   * thread creates its thread, the messages behind it follow it there. With a `clientMessageId`, only
   * that send moves.
   */
  function move(from: PendingSendTarget, to: PendingSendTarget, clientMessageId?: string): void {
    const fromKey = pendingSendKey(from);
    const toKey = pendingSendKey(to);
    if (fromKey === toKey) return;
    const queue = queues.get(fromKey) ?? [];
    const moves = (send: PendingSend) => clientMessageId === undefined || send.clientMessageId === clientMessageId;
    const moved = queue.filter(moves);
    if (moved.length === 0) return;
    queues.set(
      fromKey,
      queue.filter((send) => !moves(send)),
    );
    queues.set(toKey, [...(queues.get(toKey) ?? []), ...moved]);
    publish(fromKey);
    publish(toKey);
  }

  /** Changes what a send holds before it leaves, such as when a file that it waits for arrived. */
  function update(clientMessageId: string, content: Pick<PendingSend, "draft" | "text">): void {
    const live = locate(clientMessageId);
    if (!live) return;
    Object.assign(live.send, content);
    publish(live.key);
  }

  /**
   * Drops the sent rows whose host message is now drawn, in the transcript or the queue panel, and
   * the rows whose answer was lost that the chat shows after all (`lostClientMessageIds`). The sends
   * behind a dropped failure go on.
   */
  function settle(
    target: PendingSendTarget,
    drawnIds: ReadonlySet<string>,
    matchedClientMessageIds?: ReadonlySet<string>,
    lostClientMessageIds?: ReadonlySet<string>,
  ): void {
    const key = pendingSendKey(target);
    const queue = queues.get(key) ?? [];
    const arrived = (send: PendingSend) =>
      send.deliveryUnconfirmed &&
      (send.state === "failed" || send.state === "offline") &&
      (lostClientMessageIds?.has(send.clientMessageId) ?? false);
    const drawn = (send: PendingSend) =>
      (send.state === "sent" &&
        ((send.messageId !== null && drawnIds.has(send.messageId)) ||
          (matchedClientMessageIds?.has(send.clientMessageId) ?? false))) ||
      arrived(send);
    if (!queue.some(drawn)) return;
    const unblocked = queue.some(arrived);
    for (const send of queue)
      if (arrived(send)) {
        deliverers.delete(send.clientMessageId);
        linkRetries.delete(send.clientMessageId);
      }
    queues.set(
      key,
      queue.filter((send) => !drawn(send)),
    );
    publish(key);
    if (unblocked) pump(key);
  }

  /** The composer text of each send the host has not confirmed, per chat, oldest first. */
  function unsentTexts(): Record<string, string[]> {
    return Object.fromEntries(
      Object.entries(sends).flatMap(([key, queue]) => {
        const texts = queue.filter((send) => send.state !== "sent").map((send) => send.draft.text);
        return texts.length ? [[key, texts]] : [];
      }),
    );
  }

  return {
    list: (target: PendingSendTarget | undefined): readonly PendingSend[] =>
      target ? (sends[pendingSendKey(target)] ?? []) : [],
    unsentTexts,
    pendingRows: () => sends,
    syncServers,
    add,
    retry,
    remove,
    move,
    update,
    /** Whether a chat still has sends that did not arrive. It reads the last change at once. */
    hasUnsent: (target: PendingSendTarget): boolean =>
      (queues.get(pendingSendKey(target)) ?? []).some((send) => send.state !== "sent"),
    settle,
  };
}

export type PendingSendStore = ReturnType<typeof createPendingSendStore>;
