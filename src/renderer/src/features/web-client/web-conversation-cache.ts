import type { ConversationMessage, ConversationPage } from "@pokebots/contracts/ipc";

/**
 * The newest page of the chats that this tab showed, so a chat that opens again shows at once. Only
 * memory keeps it: a reload, a sign-out and another account start with no chat (PRIVACY.md). Each web
 * workspace makes its own, so it holds one account.
 *
 * The cache copies each page on the way in and on the way out. The store writes streamed text into the
 * pages that it shows, and those writes must not reach the kept page.
 */
export interface WebConversationCacheLimits {
  chats: number;
  /** Estimated memory of all kept pages. */
  bytes: number;
}

/** The keys of the chat pages that an earlier web client saved in the browser, and of their index. */
const SAVED_PAGE_PREFIX = "pokebots:conv-page:v1:";

/**
 * Deletes the chat pages that an earlier web client saved in this browser. Nothing reads them since the
 * cache is in memory only, and a sign-out did not delete them. Every other key stays.
 */
export function deleteSavedConversationPages(): void {
  try {
    for (const key of Object.keys(window.localStorage))
      if (key.startsWith(SAVED_PAGE_PREFIX)) window.localStorage.removeItem(key);
  } catch {
    // The browser blocks storage, so it also has no saved page.
  }
}

const WEB_CONVERSATION_CACHE_LIMITS: WebConversationCacheLimits = { chats: 30, bytes: 16 * 1024 * 1024 };

/** A guess at the memory of an object or an array and of its fields. A text costs two bytes a character. */
const OBJECT_BYTES = 64;

interface Entry {
  hostId: string;
  agentId: string;
  page: ConversationPage;
  bytes: number;
}

export interface CachedChat {
  hostId: string;
  agentId: string;
}

const chatKey = (hostId: string, agentId: string) => `${hostId}\0${agentId}`;

/** Counts the lengths of the texts. It does not build a string, so a large page costs little. */
function estimateBytes(value: unknown): number {
  if (typeof value === "string") return value.length * 2;
  if (typeof value !== "object" || value === null) return 8;
  let bytes = OBJECT_BYTES;
  for (const field of Object.values(value)) bytes += estimateBytes(field);
  return bytes;
}

function copyPage(page: ConversationPage): ConversationPage {
  return {
    ...page,
    messages: page.messages.map((message) => ({ ...message })),
    references: Object.fromEntries(Object.entries(page.references).map(([id, message]) => [id, { ...message }])),
    pageInfo: { ...page.pageInfo },
  };
}

export function createWebConversationCache(limits: WebConversationCacheLimits = WEB_CONVERSATION_CACHE_LIMITS) {
  /** The chat that the user saw longest ago is first. */
  const entries = new Map<string, Entry>();
  /** The messages that the user deleted in this tab, by chat. A read that started before the delete still has them. */
  const deleted = new Map<string, Set<string>>();
  let bytes = 0;

  function remove(key: string): Entry | undefined {
    const entry = entries.get(key);
    if (!entry) return undefined;
    entries.delete(key);
    bytes -= entry.bytes;
    return entry;
  }

  /** The page without the messages that the user deleted, also as the original that a reply quotes. */
  function withoutDeleted(hostId: string, agentId: string, page: ConversationPage): ConversationPage {
    const ids = deleted.get(chatKey(hostId, agentId));
    if (!ids) return page;
    const references: Record<string, ConversationMessage> = {};
    for (const [id, message] of Object.entries(page.references)) if (!ids.has(id)) references[id] = message;
    return { ...page, messages: page.messages.filter((message) => !ids.has(message.id)), references };
  }

  return {
    withoutDeleted,
    /** A copy of the kept page, or null. It does not count as a view. */
    peek(hostId: string, agentId: string): ConversationPage | null {
      const entry = entries.get(chatKey(hostId, agentId));
      return entry ? copyPage(entry.page) : null;
    },
    /** The user opened this chat, so it goes last. */
    viewed(hostId: string, agentId: string): void {
      const key = chatKey(hostId, agentId);
      const entry = entries.get(key);
      if (!entry) return;
      entries.delete(key);
      entries.set(key, entry);
    },
    /**
     * Keeps the newest page of a chat as the last seen one. The caller never gives a page around an
     * older message. Returns the chats that lost their page, which can be this one.
     */
    put(hostId: string, agentId: string, page: ConversationPage): CachedChat[] {
      const key = chatKey(hostId, agentId);
      const current = entries.get(key)?.page;
      if (current && current.threadId === page.threadId && page.revision < current.revision) return [];
      remove(key);
      const kept = copyPage(withoutDeleted(hostId, agentId, page));
      const entry = { hostId, agentId, page: kept, bytes: estimateBytes(kept) };
      // It would push out every other chat and still not fit.
      if (entry.bytes > limits.bytes) return [{ hostId, agentId }];
      entries.set(key, entry);
      bytes += entry.bytes;
      const evicted: CachedChat[] = [];
      for (const oldest of entries.keys()) {
        if (entries.size <= limits.chats && bytes <= limits.bytes) break;
        const gone = remove(oldest);
        if (gone) evicted.push({ hostId: gone.hostId, agentId: gone.agentId });
      }
      return evicted;
    },
    deleteMessage(hostId: string, agentId: string, messageId: string): void {
      const key = chatKey(hostId, agentId);
      const ids = deleted.get(key);
      if (ids) ids.add(messageId);
      else deleted.set(key, new Set([messageId]));
      const entry = entries.get(key);
      if (!entry) return;
      entry.page = withoutDeleted(hostId, agentId, entry.page);
      bytes -= entry.bytes;
      entry.bytes = estimateBytes(entry.page);
      bytes += entry.bytes;
    },
    forget(hostId: string, agentId: string): void {
      remove(chatKey(hostId, agentId));
    },
    /**
     * Keeps only the chats of the agents that a host lists. A chat of another thread goes too: its agent
     * started a new conversation. Returns the ids of the agents that lost their page.
     */
    keepAgents(hostId: string, agents: readonly { id: string; threadId: string | null }[]): string[] {
      const threads = new Map(agents.map((agent) => [agent.id, agent.threadId]));
      const gone: string[] = [];
      for (const [key, entry] of entries) {
        if (entry.hostId !== hostId) continue;
        const threadId = threads.get(entry.agentId);
        const { threadId: keptThreadId } = entry.page;
        if (threadId !== undefined && (!threadId || !keptThreadId || threadId === keptThreadId)) continue;
        remove(key);
        gone.push(entry.agentId);
      }
      return gone;
    },
    keepHosts(hostIds: readonly string[]): void {
      const kept = new Set(hostIds);
      for (const [key, entry] of entries) if (!kept.has(entry.hostId)) remove(key);
    },
    clear(): void {
      entries.clear();
      deleted.clear();
      bytes = 0;
    },
  };
}
