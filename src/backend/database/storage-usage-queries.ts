import type { DatabaseSync } from "node:sqlite";
import { databaseRow, databaseRows, requiredNumberColumn, requiredStringColumn } from "./database-rows";
import { cachedStatement } from "./statement-cache";

/**
 * Read-only queries for the Storage surfaces. `DatabaseSync` runs on the main thread, so every read
 * here is either one short aggregate per thread or one keyset page: the caller yields between calls
 * and the window keeps drawing while a large database is measured.
 */

export interface StorageThread {
  threadId: string;
  agentId: string;
  title: string;
}

export interface StorageThreadSize {
  messageCount: number;
  /** UTF-8 bytes of the stored message JSON. */
  bytes: number;
}

/** Where a chat shows one attachment. One file can show in several chats. */
export interface StoragePlacement {
  attachmentId: string;
  threadId: string;
  messageId: string;
  createdAt: string;
}

const STORAGE_PLACEMENT_PAGE = 500;

/** Agent chats only. A channel context thread is internal: the user never sees it as a chat. */
export function storageThreads(db: DatabaseSync, agentId?: string): StorageThread[] {
  const statement =
    agentId === undefined
      ? cachedStatement(
          db,
          `SELECT thread_id, agent_id, title FROM projection_threads
           WHERE thread_id NOT IN (SELECT thread_id FROM projection_channel_contexts)
           ORDER BY thread_id`,
        )
      : cachedStatement(
          db,
          `SELECT thread_id, agent_id, title FROM projection_threads
           WHERE thread_id NOT IN (SELECT thread_id FROM projection_channel_contexts) AND agent_id = ?
           ORDER BY thread_id`,
        );
  return databaseRows(agentId === undefined ? statement.all() : statement.all(agentId)).map((row) => ({
    threadId: requiredStringColumn(row, "thread_id"),
    agentId: requiredStringColumn(row, "agent_id"),
    title: requiredStringColumn(row, "title"),
  }));
}

/** One thread at a time, on the primary key prefix, so the caller can yield between threads. */
export function storageThreadSize(db: DatabaseSync, threadId: string): StorageThreadSize {
  const row = databaseRow(
    cachedStatement(
      db,
      `SELECT COUNT(*) AS message_count, COALESCE(SUM(length(CAST(message_json AS BLOB))), 0) AS bytes
       FROM projection_thread_messages WHERE thread_id = ?`,
    ).get(threadId),
  );
  if (!row) return { messageCount: 0, bytes: 0 };
  return { messageCount: requiredNumberColumn(row, "message_count"), bytes: requiredNumberColumn(row, "bytes") };
}

/**
 * Grouped message count and JSON byte totals for a batch of threads (or all threads for one agent /
 * host), avoiding N+1 queries over `projection_thread_messages`.
 */
export function storageThreadSizesByGroup(
  db: DatabaseSync,
  agentId?: string,
  conversationId?: string,
): Map<string, StorageThreadSize> {
  const sizes = new Map<string, StorageThreadSize>();
  const rows =
    conversationId !== undefined
      ? databaseRows(
          cachedStatement(
            db,
            `SELECT thread_id, COUNT(*) AS message_count, COALESCE(SUM(length(CAST(message_json AS BLOB))), 0) AS bytes
             FROM projection_thread_messages
             WHERE thread_id = ?
             GROUP BY thread_id`,
          ).all(conversationId),
        )
      : agentId !== undefined
        ? databaseRows(
            cachedStatement(
              db,
              `SELECT m.thread_id, COUNT(*) AS message_count, COALESCE(SUM(length(CAST(m.message_json AS BLOB))), 0) AS bytes
               FROM projection_thread_messages m
               INNER JOIN projection_threads t ON t.thread_id = m.thread_id
               WHERE t.agent_id = ?
               GROUP BY m.thread_id`,
            ).all(agentId),
          )
        : databaseRows(
            cachedStatement(
              db,
              `SELECT thread_id, COUNT(*) AS message_count, COALESCE(SUM(length(CAST(message_json AS BLOB))), 0) AS bytes
               FROM projection_thread_messages
               GROUP BY thread_id`,
            ).all(),
          );
  for (const row of rows) {
    sizes.set(requiredStringColumn(row, "thread_id"), {
      messageCount: requiredNumberColumn(row, "message_count"),
      bytes: requiredNumberColumn(row, "bytes"),
    });
  }
  return sizes;
}

/**
 * One keyset page of chat-message attachments, after `afterId`. The row id is
 * `${threadId}:${messageId}:${attachmentId}` and the owner is `${threadId}:${messageId}`, so the
 * attachment id is what follows the owner. A row that does not have that shape is skipped.
 */
export function storagePlacementPage(
  db: DatabaseSync,
  afterId: string,
  limit = STORAGE_PLACEMENT_PAGE,
): { placements: StoragePlacement[]; nextId: string | null } {
  const rows = databaseRows(
    cachedStatement(
      db,
      `SELECT attachment_id, owner_id, created_at FROM projection_attachments
       WHERE owner_kind = 'thread-message' AND attachment_id > ?
       ORDER BY attachment_id LIMIT ?`,
    ).all(afterId, limit),
  );
  const placements: StoragePlacement[] = [];
  for (const row of rows) {
    const rowId = requiredStringColumn(row, "attachment_id");
    const ownerId = requiredStringColumn(row, "owner_id");
    const separator = ownerId.indexOf(":");
    if (separator <= 0 || !rowId.startsWith(`${ownerId}:`)) continue;
    const attachmentId = rowId.slice(ownerId.length + 1);
    const messageId = ownerId.slice(separator + 1);
    if (!attachmentId || !messageId) continue;
    placements.push({
      attachmentId,
      threadId: ownerId.slice(0, separator),
      messageId,
      createdAt: requiredStringColumn(row, "created_at"),
    });
  }
  const last = rows.at(-1);
  return { placements, nextId: rows.length < limit || !last ? null : requiredStringColumn(last, "attachment_id") };
}
