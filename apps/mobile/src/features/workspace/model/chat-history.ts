import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  type ConversationPage,
  type ConversationSnapshot,
  isConversationSnapshot,
  ROUTINE_QUIET_ANSWER_ITEM_TYPE,
} from "@pokebots/contracts/ipc";
import { requireOptionalNativeModule } from "expo";
import * as Crypto from "expo-crypto";
import type { SQLiteDatabase } from "expo-sqlite";
import { decodeConversationPage } from "./conversation";
import { asciiBytes, asciiJson, asciiText, cacheKey } from "./workspace-cache-crypto";

type Page = ConversationPage | ConversationSnapshot;
type Address = [serverId: string, agentId: string] | [serverId: string, agentId: string, taskId: string];
type Guard = () => boolean;
const FILE = "chat-history-v1.sqlite";
// Leave room for indexes and SQLite metadata inside the 100 MB database.
const PAYLOAD_LIMIT = 90_000_000;
const PAGE_LIMIT = 4_000_000;
const SCHEMA = `
  PRAGMA page_size = 4096;
  PRAGMA auto_vacuum = FULL;
  PRAGMA max_page_count = 24414;
  PRAGMA secure_delete = ON;
  CREATE TABLE IF NOT EXISTS chat_pages (
    seq INTEGER PRIMARY KEY,
    account TEXT NOT NULL,
    server TEXT NOT NULL,
    agent TEXT NOT NULL,
    task INTEGER NOT NULL,
    address TEXT NOT NULL UNIQUE,
    sealed BLOB NOT NULL
  );
  CREATE INDEX IF NOT EXISTS chat_pages_scope ON chat_pages(account, server, agent, task);
`;
const supported = () => Boolean(requireOptionalNativeModule("ExpoSQLite"));

// A single native connection and queue serve every account. This allows a device-wide
// budget and keeps cache operations out of each other's SQLite transactions.
let database: SQLiteDatabase | undefined;
let tail = Promise.resolve();
function ordered<T>(run: () => Promise<T>): Promise<T> {
  const operation = tail.then(run);
  tail = operation.then(
    () => undefined,
    () => undefined,
  );
  return operation;
}

async function open(root: string) {
  if (database) return database;
  const { openDatabaseAsync } = await import("expo-sqlite");
  const connection = await openDatabaseAsync(FILE, { useNewConnection: true }, root);
  try {
    await connection.execAsync(SCHEMA);
    database = connection;
    return connection;
  } catch (error) {
    await connection.closeAsync();
    throw error;
  }
}

async function indexes(account: string, key: Crypto.AESEncryptionKey) {
  const bytes = await key.bytes();
  const blind = (parts: string[]) =>
    bytesToHex(hmac(sha256, bytes, asciiBytes(asciiJson(["chat-history-index-v1", account, ...parts]))));
  return {
    server: (id: string) => blind(["server", id]),
    agent: (serverId: string, id: string) => blind(["agent", serverId, id]),
    address: (parts: Address) => blind(["address", ...parts]),
  };
}

function binding(account: string, address: Address) {
  return asciiBytes(asciiJson(["chat-history-page-v1", account, ...address]));
}

function cacheable(page: Page) {
  const keep = ({ itemType }: Page["messages"][number]) => itemType !== ROUTINE_QUIET_ANSWER_ITEM_TYPE;
  return {
    ...page,
    messages: page.messages.filter(keep),
    ...("references" in page
      ? { references: Object.fromEntries(Object.entries(page.references).filter(([, m]) => keep(m))) }
      : {}),
  };
}

// Read the oldest index entries to make room. Neither this nor deletion loads a second chat body.
async function evict(db: SQLiteDatabase, incoming: number) {
  await db.runAsync(
    `DELETE FROM chat_pages
     WHERE seq IN (
       SELECT seq FROM (
         SELECT seq, SUM(length(sealed)) OVER (ORDER BY seq DESC) AS bytes FROM chat_pages
       ) WHERE bytes > ?
     )`,
    PAYLOAD_LIMIT - incoming,
  );
}

export function createChatHistory(
  root: string,
  account: Promise<string>,
  runForAccount: <T>(serverId: string | null, expired: T, run: () => Promise<T>) => Promise<T>,
) {
  if (!supported()) return null;

  let retainedServers: ReadonlySet<string> | undefined;
  const removedServers = new Set<string>();
  const removedPages = new Map<string, symbol>();
  const retainedAgents = new Map<string, ReadonlySet<string>>();
  const retainedTasks = new Map<string, ReadonlySet<string>>();
  const appliedRetentions = new WeakSet<ReadonlySet<string>>();
  const pageKey = (address: Address) => JSON.stringify(address);
  const allow = (address: Address) => {
    const [server, agent] = address;
    return (
      !removedServers.has(server) &&
      (retainedServers?.has(server) ?? true) &&
      (retainedAgents.get(server)?.has(agent) ?? true)
    );
  };
  const allowTask = ([server, agent, task]: Address) =>
    !task || (retainedTasks.get(pageKey([server, agent]))?.has(task) ?? true);
  const allowImport = (address: Address) => allow(address) && allowTask(address) && !removedPages.has(pageKey(address));

  const run = <T>(serverId: string | null, fallback: T, operation: (db: SQLiteDatabase) => Promise<T>) =>
    runForAccount(serverId, fallback, () => ordered(async () => operation(await open(root)))).catch(() => fallback);

  const read = <T extends Page>(address: Address, decode: (value: unknown) => T | null) => {
    const idAtStart = removedPages.get(pageKey(address));
    const current = () => idAtStart === removedPages.get(pageKey(address)) && allow(address) && allowTask(address);
    return run<T | null>(address[0], null, async (db) => {
      if (!current()) return null;
      const key = await cacheKey();
      if (!key) return null;
      const scope = await account;
      const id = (await indexes(scope, key)).address(address);
      const row = await db.getFirstAsync<{ sealed: Uint8Array }>("SELECT sealed FROM chat_pages WHERE address = ?", id);
      if (!row) return null;
      try {
        const plain = await Crypto.aesDecryptAsync(Crypto.AESSealedData.fromCombined(row.sealed), key, {
          output: "bytes",
          additionalData: binding(scope, address),
        });
        const page = decode(JSON.parse(asciiText(plain)));
        if (page?.agentId === address[1]) return current() ? page : null;
      } catch {
        // A damaged record is a cache miss. The host can still load the chat.
      }
      await db.runAsync("DELETE FROM chat_pages WHERE address = ?", id);
      return null;
    });
  };

  const write = (address: Address, page: Page, current?: Guard, importOnly = false) =>
    run<boolean>(address[0], false, async (db) => {
      if (!allow(address) || !allowTask(address) || (importOnly && !allowImport(address))) return importOnly;
      if (current && !current()) return false;
      const key = await cacheKey();
      if (!key) return false;
      const scope = await account;
      const tags = await indexes(scope, key);
      const id = tags.address(address);
      if (importOnly && (await db.getFirstAsync("SELECT 1 FROM chat_pages WHERE address = ?", id))) return true;
      const json = asciiJson(cacheable(page));
      if (json.length > PAGE_LIMIT) {
        if (!importOnly) await db.runAsync("DELETE FROM chat_pages WHERE address = ?", id);
        return false;
      }
      const sealed = await Crypto.aesEncryptAsync(asciiBytes(json), key, { additionalData: binding(scope, address) });
      const bytes = await sealed.combined();
      if (!allow(address) || !allowTask(address) || (importOnly && !allowImport(address))) return importOnly;
      if (current && !current()) return false;
      // The queue is the only caller of this connection, including during sign-out.
      await db.withTransactionAsync(async () => {
        await db.runAsync("DELETE FROM chat_pages WHERE address = ?", id);
        await evict(db, bytes.byteLength);
        await db.runAsync(
          "INSERT INTO chat_pages (account, server, agent, task, address, sealed) VALUES (?, ?, ?, ?, ?, ?)",
          scope,
          tags.server(address[0]),
          tags.agent(address[0], address[1]),
          Number(address.length === 3),
          id,
          bytes,
        );
      });
      return true;
    });

  // Agent and task list events also report progress. A repeated list of IDs needs no SQLite work.
  const retain = (
    serverId: string,
    id: string,
    lists: Map<string, ReadonlySet<string>>,
    ids: readonly string[],
    apply: (db: SQLiteDatabase, scope: string, tags: Awaited<ReturnType<typeof indexes>>) => Promise<void>,
  ) => {
    const next = new Set(ids);
    const previous = lists.get(id);
    if (
      previous &&
      appliedRetentions.has(previous) &&
      next.size === previous.size &&
      ids.every((item) => previous.has(item))
    )
      return Promise.resolve();
    lists.set(id, next);
    appliedRetentions.add(next);
    return run<boolean>(serverId, false, async (db) => {
      const key = await cacheKey();
      if (!key) return false;
      const scope = await account;
      await apply(db, scope, await indexes(scope, key));
      return true;
    }).then((saved) => {
      if (!saved) appliedRetentions.delete(next);
    });
  };

  return {
    canImport: allowImport,
    readMain: (serverId: string, agentId: string) => read([serverId, agentId], decodeConversationPage),
    readTask: (serverId: string, agentId: string, taskId: string) =>
      read([serverId, agentId, taskId], (value) => (isConversationSnapshot(value) ? value : null)),
    write,
    remove: (address: Address) => {
      removedPages.set(pageKey(address), Symbol());
      return run(address[0], undefined, async (db) => {
        const key = await cacheKey();
        if (!key) return;
        const id = (await indexes(await account, key)).address(address);
        await db.runAsync("DELETE FROM chat_pages WHERE address = ?", id);
      });
    },
    removeServer: (serverId: string) => {
      removedServers.add(serverId);
      retainedAgents.delete(serverId);
      return run(serverId, undefined, async (db) => {
        const key = await cacheKey();
        if (!key) return;
        const scope = await account;
        const server = (await indexes(scope, key)).server(serverId);
        await db.runAsync("DELETE FROM chat_pages WHERE account = ? AND server = ?", scope, server);
      });
    },
    retainServers: (serverIds: readonly string[]) => {
      retainedServers = new Set(serverIds);
      for (const id of serverIds) removedServers.delete(id);
      return run(null, undefined, async (db) => {
        const key = await cacheKey();
        if (!key) return;
        const scope = await account;
        const tags = await indexes(scope, key);
        await db.runAsync(
          "DELETE FROM chat_pages WHERE account = ? AND server NOT IN (SELECT value FROM json_each(?))",
          scope,
          JSON.stringify(serverIds.map(tags.server)),
        );
      });
    },
    retainAgents: (serverId: string, agentIds: readonly string[]) =>
      retain(serverId, serverId, retainedAgents, agentIds, async (db, scope, tags) => {
        await db.runAsync(
          "DELETE FROM chat_pages WHERE account = ? AND server = ? AND agent NOT IN (SELECT value FROM json_each(?))",
          scope,
          tags.server(serverId),
          JSON.stringify(agentIds.map((id) => tags.agent(serverId, id))),
        );
      }),
    allowUnlistedTasks: (serverId: string, agentId: string) => {
      retainedTasks.delete(pageKey([serverId, agentId]));
    },
    retainTasks: (serverId: string, agentId: string, taskIds: readonly string[]) =>
      retain(serverId, pageKey([serverId, agentId]), retainedTasks, taskIds, async (db, scope, tags) => {
        await db.runAsync(
          "DELETE FROM chat_pages WHERE account = ? AND server = ? AND agent = ? AND task = 1 AND address NOT IN (SELECT value FROM json_each(?))",
          scope,
          tags.server(serverId),
          tags.agent(serverId, agentId),
          JSON.stringify(taskIds.map((taskId) => tags.address([serverId, agentId, taskId]))),
        );
      }),
  };
}

export function deleteChatHistoryForAccount(root: string, account: string) {
  if (!supported()) return Promise.resolve();
  return ordered(async () => {
    await (await open(root)).runAsync("DELETE FROM chat_pages WHERE account = ?", account);
  });
}

export function deleteChatHistory() {
  return ordered(async () => {
    const connection = database;
    database = undefined;
    await connection?.closeAsync();
  });
}
