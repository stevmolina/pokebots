import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";

/**
 * What a notification names. `directMemberId` is the other member of a direct message. A tap then
 * opens that person. An agent alert has no `directMemberId`, and an empty `agentId` opens nothing.
 */
export interface NotificationDataTarget {
  agentId: string;
  serverId: string | null;
  threadId: string | null;
  directMemberId?: string;
  channelId?: string;
}

/** The tap target in notification data, or null when the data names neither a person nor an agent. */
export function notificationTargetFromData(data: object | null | undefined): NotificationDataTarget | null {
  if (!isDynamicRecord(data)) return null;
  const serverId = data.serverId;
  const threadId = data.threadId;
  const target = {
    serverId: isString(serverId) && serverId ? serverId : null,
    threadId: isString(threadId) && threadId ? threadId : null,
  };
  const directMemberId = data.directMemberId;
  if (directMemberId !== undefined || data.kind === "direct") {
    if (!isString(directMemberId) || !directMemberId || !target.serverId || data.agentId !== "" || target.threadId)
      return null;
    return { ...target, agentId: "", directMemberId };
  }
  const agentId = data.agentId;
  if (!isString(agentId) || !agentId) return null;
  const channelId = data.channelId;
  return { ...target, agentId, ...(isString(channelId) && channelId ? { channelId } : {}) };
}
