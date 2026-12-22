import type { ChannelPage } from "@pokebots/contracts/ipc";
import type { AgentMessage } from "@pokebots/ui/data";
import { createMemo } from "solid-js";
import { agentMessagesEqual } from "../../app-message-projection";
import { channelConversationRows, channelMessageHasContent } from "./channel-conversation-rows";

/**
 * The rows of a channel, or of one thread of a room.
 *
 * A row keeps its object while it does not change, so a streamed chunk draws one row again and not
 * the whole transcript.
 *
 * A row that comes after the rows this view already drew arrives live, so it enters as a new bubble
 * of an agent chat does. Before, a channel message showed in one frame. The rows of the first page
 * and of an older page do not enter. The reader's own message does not enter again: the row that
 * the send drew at once entered already.
 */
export function createChannelRows(page: () => ChannelPage | null, ownRow: (row: AgentMessage) => boolean) {
  let rowsById = new Map<string, AgentMessage>();
  let drawn = false;
  return createMemo((): AgentMessage[] => {
    const current = page();
    if (!current) return [];
    const next = new Map<string, AgentMessage>();
    const mappedRows = channelConversationRows(current.messages.filter(channelMessageHasContent), current.tasks);
    const lastKnown = mappedRows.findLastIndex((mapped) => rowsById.has(mapped.id));
    const rows = mappedRows.map((mapped, index) => {
      const known = rowsById.get(mapped.id);
      const live = known ? known.animate === true : drawn && index > lastKnown && !ownRow(mapped);
      const fresh = live ? { ...mapped, animate: true } : mapped;
      const row = known && agentMessagesEqual(known, fresh) ? known : fresh;
      next.set(row.id, row);
      return row;
    });
    rowsById = next;
    drawn = true;
    return rows;
  });
}
