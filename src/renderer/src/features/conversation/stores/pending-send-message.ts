import type { AgentMessage } from "@pokebots/ui/data";
import { formatMessageTime } from "../../../app-message-projection";
import { PENDING_SEND_ID_PREFIX, type PendingSend } from "./pending-send-store";

/** The row a pending send draws in the timeline, until the host's own row replaces it. */
export function pendingSendMessage(send: PendingSend): AgentMessage {
  return {
    id: `${PENDING_SEND_ID_PREFIX}${send.clientMessageId}`,
    author: "you",
    body: send.text,
    time: formatMessageTime(send.createdAt),
    createdAt: send.createdAt,
    replyToMessageId: send.draft.replyToMessageId,
    attachments: send.draft.attachments,
    // The user's own message rises into the chat when it is sent, as Grok Bot's does. Each id enters once.
    animate: true,
  };
}
