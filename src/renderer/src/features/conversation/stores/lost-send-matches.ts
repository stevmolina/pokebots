import type { QueueDelivery } from "@pokebots/contracts/ipc";
import type { AgentMessage } from "@pokebots/ui/data";
import { createMemo } from "solid-js";
import { sendMatchesStored } from "./pending-send-message";
import type { PendingSend } from "./pending-send-store";

/** The host's clock can run behind this computer's. */
const CLOCK_SKEW_MS = 2 * 60 * 1000;

interface StoredRow {
  id: string;
  text: string;
  attachments: readonly { name: string }[] | undefined;
  createdAt: string | undefined;
}

/**
 * The sends whose answer was lost that the chat shows after all, by `clientMessageId`. The host does
 * not name the client id of a stored message, so a row matches by its text and files: an own message
 * or queued delivery that came after the send. The rows on screen while the send was in flight never
 * count, so an earlier message with the same text is not taken. A send first seen after it failed
 * (the chat opened later) takes only a row stored after it started.
 */
export function createLostSendMatches(options: {
  sends: () => readonly PendingSend[];
  hostMessages: () => readonly AgentMessage[];
  queuedDeliveries: () => readonly QueueDelivery[];
  /** Whether a message is the reader's own. Default: the author is the reader. */
  own?: ((message: AgentMessage) => boolean) | undefined;
}): () => ReadonlySet<string> {
  const before = new Map<string, ReadonlySet<string>>();
  const own = options.own ?? ((message: AgentMessage) => message.author === "you");
  const storedRows = (): StoredRow[] => [
    ...options
      .hostMessages()
      .filter(own)
      .map((message) => ({
        id: message.id,
        text: message.body,
        attachments: message.attachments,
        createdAt: message.createdAt,
      })),
    ...options
      .queuedDeliveries()
      .filter((delivery) => delivery.sender.kind === "user")
      .map((delivery) => ({
        id: delivery.id,
        text: delivery.text,
        attachments: delivery.attachments,
        createdAt: delivery.createdAt,
      })),
  ];
  return createMemo((): ReadonlySet<string> => {
    const sends = options.sends();
    for (const id of before.keys()) if (!sends.some((send) => send.clientMessageId === id)) before.delete(id);
    const starting = sends.filter(
      (send) => !before.has(send.clientMessageId) && (send.state === "waiting" || send.state === "sending"),
    );
    const lost = sends.filter(
      (send) => send.deliveryUnconfirmed && (send.state === "failed" || send.state === "offline"),
    );
    const found = new Set<string>();
    // The transcript is read only while a send starts or a lost one waits, so a streaming reply does
    // not run this for nothing.
    if (starting.length === 0 && lost.length === 0) return found;
    const rows = storedRows();
    if (starting.length > 0) {
      const ids = new Set(rows.map((row) => row.id));
      for (const send of starting) before.set(send.clientMessageId, ids);
    }
    const taken = new Set(sends.flatMap((send) => (send.messageId ? [send.messageId] : [])));
    for (const send of lost) {
      const earlier = before.get(send.clientMessageId);
      const since = Date.parse(send.createdAt) - CLOCK_SKEW_MS;
      const match = rows.find(
        (row) =>
          !taken.has(row.id) &&
          (earlier ? !earlier.has(row.id) : row.createdAt !== undefined && Date.parse(row.createdAt) >= since) &&
          sendMatchesStored(send, row.text, row.attachments),
      );
      if (!match) continue;
      found.add(send.clientMessageId);
      taken.add(match.id);
    }
    return found;
  });
}
