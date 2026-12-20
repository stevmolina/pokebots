import { uniqueAttachmentName } from "@pokebots/contracts/attachment-files";
import { rewriteAttachmentReferences } from "@pokebots/contracts/attachment-references";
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

/** Ignore the new file ids the host assigns when it saves a draft. */
function storedTextKey(value: string, names?: ReadonlyMap<string, string>): string {
  return rewriteAttachmentReferences(value, (reference) => ({
    attachmentId: "stored",
    name: names?.get(reference.attachmentId) ?? reference.name,
  })).trim();
}

/** Joined servers return no first message id. Match the text and files as the host saved them. */
export function sendMatchesStored(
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
