import { isStorageGb } from "@pokebots/contracts/billing";
import {
  type AgentTasksSnapshot,
  type AvatarColor,
  type ChannelPage,
  type ChannelSummary,
  type ConversationPage,
  type ConversationSnapshot,
  decodeChannelPage,
  decodeChannelSummaries,
  isAgentTasksSnapshot,
  isAvatarColor,
  isConversationSnapshot,
  ROUTINE_QUIET_ANSWER_ITEM_TYPE,
  type SidebarLayoutSnapshot,
} from "@pokebots/contracts/ipc";
import { isBoolean, isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";
import { optionalServerAppearanceField } from "@pokebots/contracts/team-protocol/host-appearance-v1";
import type { RemoteTeamHost } from "@pokebots/team-client";
import { decodeServerUpdateRequests, type ServerUpdateRequests } from "@pokebots/team-client/server-update-requests";
import * as Crypto from "expo-crypto";
import * as FileSystem from "expo-file-system/legacy";
import { createChatHistory, deleteChatHistory, deleteChatHistoryForAccount } from "./chat-history";
import { decodeConversationPage } from "./conversation";
import { type DrawerSnapshot, decodeDrawerSnapshot } from "./drawer-snapshot";
import { decodePeerHints, type PeerHints } from "./peer-hints";
import { asciiBytes, asciiJson, asciiText, cacheKey, deleteCacheKey } from "./workspace-cache-crypto";
import { decodeAgentSummaries, decodeSidebarLayout, type RemoteAgent } from "./workspace-records";

/** What the phone shows for one server before its connection is back. The host stays the source of truth. */
interface CachedServer {
  agents: RemoteAgent[];
  /** The host's hidden agents, or null for a host without `agent-hidden-v1`. */
  hidden: string[] | null;
  /**
   * The colour of each agent that has one, or null for a host without `agent-colors-v1`. A file of an
   * older build has none.
   */
  colors: { agentId: string; color: AvatarColor }[] | null;
  sidebar: SidebarLayoutSnapshot | null;
  conversations: ConversationPage[];
  /**
   * The capabilities of the last connection, so the first connection after a start reads the
   * workspace with its compatibility check. Null in a file from before them.
   */
  capabilities: readonly string[] | null;
  /** The last values of the drawer. A file of an older build has none. */
  drawer: DrawerSnapshot | null;
  /**
   * The channel list and the latest messages of the loaded channels, or null for a host without
   * channels. A file of an older build has none.
   */
  channels: { channels: ChannelSummary[]; pages: ChannelPage[] } | null;
}

export interface WorkspaceCache {
  history: ReturnType<typeof createChatHistory>;
  readMainHistory(serverId: string, agentId: string): Promise<ConversationPage | null>;
  readTaskHistory(serverId: string, agentId: string, taskId: string): Promise<ConversationSnapshot | null>;
  read(serverId: string): Promise<CachedServer | null>;
  /** True when the file is written. False when the keychain gives no key, so nothing is written. */
  write(serverId: string, value: CachedServer): Promise<boolean>;
  remove(serverId: string): Promise<void>;
  /** Deletes the files of the servers that the account no longer lists, also those removed while the app was closed. */
  retain(serverIds: readonly string[]): Promise<void>;
  /** The last server list of the account service, so the connections start before it answers again. */
  readHosts(): Promise<RemoteTeamHost[] | null>;
  writeHosts(hosts: readonly RemoteTeamHost[]): Promise<void>;
  /** The connection hints of a server (`peer-hints.ts`). `remove` and `retain` delete them with its file. */
  readHints(serverId: string): Promise<PeerHints | null>;
  writeHints(serverId: string, hints: PeerHints): Promise<void>;
  /** The saved requests of "Update all" (`server-update-requests.ts`). Sign-out deletes them with the folder. */
  readUpdateRequests(): Promise<ServerUpdateRequests | null>;
  writeUpdateRequests(requests: ServerUpdateRequests): Promise<void>;
  /**
   * Recent task lists and task pages of one server. A separate file from the 3 MB server copy, with
   * its own budget. The host stays the source of truth.
   */
  readSessions(serverId: string): Promise<CachedSessions | null>;
  /** True when the file is written. False when the keychain gives no key, or the account signed out. */
  writeSessions(serverId: string, value: CachedSessions): Promise<boolean>;
}

/** Task lists and the newest pages of recent threads. Not part of the server file an old build reads. */
export interface CachedSessions {
  savedAt: number;
  lists: AgentTasksSnapshot[];
  pages: { taskId: string; conversation: ConversationSnapshot }[];
}

const FORMAT = 1;
const ROOT = "workspace-cache-v1/";
/** `segment` never makes a `~`, so no server file has this name. */
const HOSTS_NAME = "~hosts";
/** The prefix of the hints file of a server. Also with a `~`, so no server file has such a name. */
const HINTS_PREFIX = "~hints~";
/** The saved server update requests. It is not a server file name either. */
const UPDATES_NAME = "~updates";
/** Recent task sessions of one server. Its own file, so the 3 MB server budget does not drop them. */
const SESSIONS_PREFIX = "~sessions~";
/** Escaped JSON of the session file. Eight pages, then the lists, and the oldest pages go first. */
const SESSION_JSON_LIMIT = 1_500_000;
const SESSION_PAGE_LIMIT = 8;
/**
 * The escaped JSON of a server file. Base64 adds a third, so the file stays under 4 MB. A server with
 * more keeps its agents and the chats that fit, newest first.
 */
const MAX_JSON_LENGTH = 3 * 1024 * 1024;

const segment = (value: string) => value.replace(/[^A-Za-z0-9._-]/gu, "_").replace(/^\.+/u, "_");
const rootDirectory = () => (FileSystem.cacheDirectory ? `${FileSystem.cacheDirectory}${ROOT}` : null);

/** The kept colours. A bad entry is left out, so the agents still show. */
function decodeCachedColors(value: unknown): CachedServer["colors"] {
  if (!Array.isArray(value)) return null;
  return value.flatMap((entry: unknown) =>
    isDynamicRecord(entry) && isString(entry.agentId) && isAvatarColor(entry.color)
      ? [{ agentId: entry.agentId, color: entry.color }]
      : [],
  );
}

/** The kept channels. A bad value drops only the channels, so the agents and chats still show. */
function decodeCachedChannels(value: unknown): CachedServer["channels"] {
  if (!isDynamicRecord(value) || !Array.isArray(value.pages)) return null;
  try {
    return { channels: decodeChannelSummaries(value.channels), pages: value.pages.map(decodeChannelPage) };
  } catch {
    return null;
  }
}

function decodeCachedServer(value: unknown): CachedServer {
  if (
    !isDynamicRecord(value) ||
    value.format !== FORMAT ||
    !Array.isArray(value.conversations) ||
    (value.hidden !== null && !(Array.isArray(value.hidden) && value.hidden.every(isString)))
  )
    throw new Error("The workspace cache is invalid.");
  const capabilities = value.capabilities;
  return {
    agents: decodeAgentSummaries(value.agents),
    hidden: value.hidden,
    colors: decodeCachedColors(value.colors),
    sidebar: value.sidebar === null ? null : decodeSidebarLayout(value.sidebar),
    conversations: value.conversations.map(decodeConversationPage),
    // A bad list drops only the early reads: the first connection then waits for its check.
    capabilities: Array.isArray(capabilities) && capabilities.every(isString) ? capabilities : null,
    drawer: decodeDrawerSnapshot(value.drawer),
    channels: decodeCachedChannels(value.channels),
  };
}

/** A server record as `RemoteTeamDirectoryClient.listHosts` gave it, its key already checked there. */
function decodeCachedHost(value: unknown): RemoteTeamHost {
  if (!isDynamicRecord(value)) throw new Error("The cached server list is invalid.");
  const { hostId, name, logoKey, devicePublicKey, membershipId, role, memberLimit, hosted, keyChangedAt } = value;
  const { restartAvailable, storageGb, appearance } = value;
  if (
    !isString(hostId) ||
    !isString(name) ||
    (logoKey !== null && !isString(logoKey)) ||
    !isString(devicePublicKey) ||
    !devicePublicKey ||
    !isString(membershipId) ||
    (role !== "owner" && role !== "admin" && role !== "member") ||
    (memberLimit !== undefined && !(isNumber(memberLimit) && Number.isSafeInteger(memberLimit))) ||
    (hosted !== undefined && !isBoolean(hosted)) ||
    (keyChangedAt !== undefined && !isNumber(keyChangedAt))
  )
    throw new Error("The cached server list is invalid.");
  return {
    hostId,
    name,
    logoKey,
    devicePublicKey,
    membershipId,
    role,
    ...(memberLimit === undefined ? {} : { memberLimit }),
    ...(hosted === undefined ? {} : { hosted }),
    // A bad value drops only the flag: the next server list writes it again.
    ...(isBoolean(restartAvailable) ? { restartAvailable } : {}),
    ...(isStorageGb(storageGb) ? { storageGb } : {}),
    // A file of an older build has no appearance, and a bad one is dropped: the next server list writes it again.
    ...optionalServerAppearanceField(appearance),
    ...(keyChangedAt === undefined ? {} : { keyChangedAt }),
  };
}

/** Keeps active pages, then the newest, and drops pages before lists when the file is over its budget. */
function boundSessions(value: CachedSessions): CachedSessions {
  const tasks = new Map(value.lists.flatMap((list) => list.tasks.map((task) => [task.id, task] as const)));
  const active = (taskId: string) => {
    const task = tasks.get(taskId);
    return Boolean(task && (task.state === "running" || task.state === "queued" || task.activeTurnId));
  };
  const pages = value.pages
    .filter((page) => tasks.has(page.taskId))
    .sort((a, b) => {
      const rank = Number(active(b.taskId)) - Number(active(a.taskId));
      return rank || (tasks.get(b.taskId)?.updatedAt ?? "").localeCompare(tasks.get(a.taskId)?.updatedAt ?? "");
    })
    .slice(0, SESSION_PAGE_LIMIT)
    .map((page) => ({
      ...page,
      conversation: {
        ...page.conversation,
        messages: page.conversation.messages.filter((message) => message.itemType !== ROUTINE_QUIET_ANSWER_ITEM_TYPE),
      },
    }));
  const keptPages = new Set(pages.map((page) => page.taskId));
  const newest = (list: AgentTasksSnapshot) =>
    list.tasks.reduce((at, task) => (task.updatedAt > at ? task.updatedAt : at), "");
  const lists = [...value.lists].sort((a, b) => {
    const rank =
      Number(b.tasks.some((task) => keptPages.has(task.id) && active(task.id))) -
      Number(a.tasks.some((task) => keptPages.has(task.id) && active(task.id)));
    return rank || newest(b).localeCompare(newest(a));
  });
  // Count each escaped item once. A large page must not evict every smaller chat.
  let remaining =
    SESSION_JSON_LIMIT - asciiJson({ format: FORMAT, savedAt: value.savedAt, lists: [], pages: [] }).length;
  const fits = (item: AgentTasksSnapshot | CachedSessions["pages"][number]) => {
    const bytes = asciiJson(item).length + 1;
    if (bytes > remaining) return false;
    remaining -= bytes;
    return true;
  };
  const chosenLists = lists.filter(fits);
  const known = new Set(chosenLists.flatMap((list) => list.tasks.map((task) => task.id)));
  return {
    savedAt: value.savedAt,
    lists: chosenLists,
    pages: pages.filter((page) => known.has(page.taskId) && fits(page)),
  };
}

function decodeCachedSessions(value: unknown): CachedSessions {
  if (
    !isDynamicRecord(value) ||
    value.format !== FORMAT ||
    !isNumber(value.savedAt) ||
    !Array.isArray(value.lists) ||
    !Array.isArray(value.pages) ||
    !value.lists.every(isAgentTasksSnapshot)
  )
    throw new Error("The session cache is invalid.");
  return {
    savedAt: value.savedAt,
    lists: value.lists,
    pages: value.pages.map((page: unknown) => {
      if (!isDynamicRecord(page) || !isString(page.taskId) || !isConversationSnapshot(page.conversation))
        throw new Error("The session cache is invalid.");
      return { taskId: page.taskId, conversation: page.conversation };
    }),
  };
}

function decodeCachedHosts(value: unknown): RemoteTeamHost[] {
  if (!isDynamicRecord(value) || value.format !== FORMAT || !Array.isArray(value.hosts))
    throw new Error("The cached server list is invalid.");
  return value.hosts.map(decodeCachedHost);
}

// All handles of a signed-in account share a lifetime. Sign-out invalidates them
// synchronously, then drains native I/O before deleting the folder and key.
const accountJobs = new Map<string, Set<Promise<void>>>();
let cleanup = Promise.resolve();

function purge(scope: string | null, remove: () => Promise<void>): Promise<void> {
  const pending = [cleanup];
  for (const [id, jobs] of accountJobs) {
    if (scope !== null && scope !== id) continue;
    accountJobs.delete(id);
    pending.push(...jobs);
  }
  cleanup = Promise.all(pending)
    .then(remove)
    .catch(() => undefined);
  return cleanup;
}

/**
 * The server list, and the agents, sections, recent chats and channels of each server of one account, so the
 * app shows them at once after a start, before the account service and the connection answer. Also the
 * connection hints of each server (`peer-hints.ts`), so a new peer page connects in fewer round trips. The
 * list and each server have one file in `Library/Caches`, which is not in a backup and which the
 * system can delete when the device is low on storage. The files are sealed with AES-256-GCM and
 * bound to the account and to the server, or to the list.
 */
export function createWorkspaceCache(scope: string): WorkspaceCache | null {
  const root = rootDirectory();
  if (!root) return null;
  const jobs = accountJobs.get(scope) ?? new Set<Promise<void>>();
  accountJobs.set(scope, jobs);
  const account = Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, scope);
  type FileKind = "server" | "hints" | "sessions";
  const prefixes = { server: "", hints: HINTS_PREFIX, sessions: SESSIONS_PREFIX };
  const paths = async (serverId: string | null, kind: FileKind = "server") => {
    const folder = `${root}${await account}/`;
    const name = serverId === null ? HOSTS_NAME : prefixes[kind] + segment(serverId);
    return { folder, file: `${folder}${name}.bin`, next: `${folder}${name}.next.bin` };
  };
  // Preserve the released server and hints bindings. A session file opens only as a session file.
  const binding = async (serverId: string | null, kind: FileKind) =>
    asciiBytes(
      asciiJson(kind === "server" ? [FORMAT, await account, serverId] : [FORMAT, await account, serverId, kind]),
    );
  // A remove that follows a write of the same server runs after it, so the file does not come back.
  const ordered = () => {
    const queues = new Map<string | null, Promise<unknown>>();
    return <T>(serverId: string | null, expired: T, operation: () => Promise<T>): Promise<T> => {
      const result = (queues.get(serverId) ?? cleanup).then(async () => {
        if (accountJobs.get(scope) !== jobs) return expired;
        const value = await operation();
        return accountJobs.get(scope) === jobs ? value : expired;
      });
      const tail = result.then(
        () => undefined,
        () => undefined,
      );
      jobs.add(tail);
      queues.set(serverId, tail);
      void tail.then(() => {
        jobs.delete(tail);
        if (queues.get(serverId) === tail) queues.delete(serverId);
      });
      return result;
    };
  };
  const updatesPaths = async () => {
    const folder = `${root}${await account}/`;
    return { folder, file: `${folder}${UPDATES_NAME}.bin`, next: `${folder}${UPDATES_NAME}.next.bin` };
  };
  // Its own binding, so it does not open as the server list.
  const updatesBinding = async () => asciiBytes(asciiJson([FORMAT, await account, null, "updates"]));
  const updatesInOrder = ordered();
  const inOrder = ordered();
  const hintsInOrder = ordered();
  const sessionsInOrder = ordered();
  const orders = { server: inOrder, hints: hintsInOrder, sessions: sessionsInOrder };
  const history = createChatHistory(root, account, ordered());
  const readFile = async <T>(
    serverId: string | null,
    decode: (value: unknown) => T,
    kind: FileKind,
  ): Promise<T | null> => {
    const key = await cacheKey();
    if (!key) return null;
    const { file } = await paths(serverId, kind);
    if (!(await FileSystem.getInfoAsync(file)).exists) return null;
    try {
      const sealed = Crypto.AESSealedData.fromCombined(await FileSystem.readAsStringAsync(file));
      const plain = await Crypto.aesDecryptAsync(sealed, key, {
        output: "bytes",
        additionalData: await binding(serverId, kind),
      });
      return decode(JSON.parse(asciiText(plain)));
    } catch {
      // A file of an older format, of another key or a damaged one: the server loads as before.
      await FileSystem.deleteAsync(file, { idempotent: true });
      return null;
    }
  };
  const open = <T>(serverId: string | null, decode: (value: unknown) => T, kind: FileKind = "server") =>
    orders[kind](serverId, null, () => readFile(serverId, decode, kind));
  const seal = async (
    serverId: string | null,
    key: Crypto.AESEncryptionKey,
    json: string,
    kind: FileKind = "server",
  ) => {
    const sealed = await Crypto.aesEncryptAsync(asciiBytes(json), key, {
      additionalData: await binding(serverId, kind),
    });
    const { folder, file, next } = await paths(serverId, kind);
    await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
    await FileSystem.writeAsStringAsync(next, await sealed.combined("base64"));
    await FileSystem.deleteAsync(file, { idempotent: true });
    await FileSystem.moveAsync({ from: next, to: file });
  };

  const writeServerFile = async (serverId: string, key: Crypto.AESEncryptionKey, value: CachedServer) => {
    // A provider that this build does not know goes back to `provider`, where the decoder reads it.
    const agents = value.agents.map(({ foreignProvider, ...agent }) => ({
      ...agent,
      provider: agent.provider ?? foreignProvider,
    }));
    // Each page counts with its escapes and the comma before it. Chats and channels share the
    // limit, newest first. Each page becomes JSON one time: the kept pages go into the file text
    // in place of two markers, so the file is the same as `asciiJson` of the whole value.
    const marker = Crypto.randomUUID();
    const conversationsMarker = `${marker}:conversations`;
    const channelPagesMarker = `${marker}:channel-pages`;
    const channels = value.channels && { channels: value.channels.channels, pages: channelPagesMarker };
    const head = asciiJson({ format: FORMAT, ...value, agents, conversations: conversationsMarker, channels });
    // A marker in quotes stands where `[]` stands in a file with no pages.
    let length = head.length - conversationsMarker.length - (channels ? channelPagesMarker.length : 0);
    const conversations: string[] = [];
    const channelPages: string[] = [];
    const pages = [
      // A quiet routine answer (`routine-quiet-answers-v1`) stays out: the bundle in the binary, which
      // a rollback runs, would read it from this file as a new answer.
      ...value.conversations.map((page) => {
        const messages = page.messages.filter(({ itemType }) => itemType !== ROUTINE_QUIET_ANSWER_ITEM_TYPE);
        return { page: { ...page, messages }, at: messages.at(-1)?.createdAt ?? "", kept: conversations };
      }),
      ...(value.channels?.pages ?? []).map((page) => ({
        page,
        at: page.messages.at(-1)?.message.createdAt ?? "",
        kept: channelPages,
      })),
    ].sort((a, b) => b.at.localeCompare(a.at));
    for (const { page, kept } of pages) {
      const json = asciiJson(page);
      length += json.length + 1;
      if (length > MAX_JSON_LENGTH) break;
      kept.push(json);
    }
    // A function gives the text as it is: a replacement string reads `$&` and `$1` in the pages.
    const json = head
      .replace(`"${conversationsMarker}"`, () => `[${conversations.join(",")}]`)
      .replace(`"${channelPagesMarker}"`, () => `[${channelPages.join(",")}]`);
    await seal(serverId, key, json);
  };

  // Import released snapshots once before replacing them. An authoritative row already in
  // SQLite wins over an older snapshot. Keep the legacy file when native storage is unavailable.
  const importedMain = new Set<string>();
  const importedTasks = new Set<string>();
  const importMain = async (serverId: string, value: CachedServer | null) => {
    if (!history || importedMain.has(serverId)) return;
    for (const page of [...(value?.conversations ?? [])].reverse())
      if (!(await history.write([serverId, page.agentId], page, undefined, true))) return;
    importedMain.add(serverId);
  };
  const importTasks = async (serverId: string, value: CachedSessions | null) => {
    if (!history || importedTasks.has(serverId)) return;
    for (const { taskId, conversation } of [...(value?.pages ?? [])].reverse())
      if (!(await history.write([serverId, conversation.agentId, taskId], conversation, undefined, true))) return;
    importedTasks.add(serverId);
  };

  return {
    history,
    readMainHistory: async (serverId, agentId) => {
      if (!history) return null;
      const imported = importedMain.has(serverId);
      const page = await history.readMain(serverId, agentId);
      if (page || imported) return page;
      return inOrder(serverId, null, async () => {
        if (importedMain.has(serverId)) return history.readMain(serverId, agentId);
        if (!history.canImport([serverId, agentId])) return null;
        const legacy = await readFile(serverId, decodeCachedServer, "server");
        if (!history.canImport([serverId, agentId])) return null;
        return legacy?.conversations.find((item) => item.agentId === agentId) ?? null;
      }).catch(() => null);
    },
    readTaskHistory: async (serverId, agentId, taskId) => {
      if (!history) return null;
      const imported = importedTasks.has(serverId);
      const page = await history.readTask(serverId, agentId, taskId);
      if (page || imported) return page;
      return sessionsInOrder(serverId, null, async () => {
        if (importedTasks.has(serverId)) return history.readTask(serverId, agentId, taskId);
        if (!history.canImport([serverId, agentId, taskId])) return null;
        const legacy = await readFile(serverId, decodeCachedSessions, "sessions");
        if (!history.canImport([serverId, agentId, taskId])) return null;
        return (
          legacy?.pages.find((item) => item.taskId === taskId && item.conversation.agentId === agentId)?.conversation ??
          null
        );
      }).catch(() => null);
    },
    readUpdateRequests: () =>
      updatesInOrder(null, null, async () => {
        const key = await cacheKey();
        if (!key) return null;
        const { file } = await updatesPaths();
        if (!(await FileSystem.getInfoAsync(file)).exists) return null;
        try {
          const sealed = Crypto.AESSealedData.fromCombined(await FileSystem.readAsStringAsync(file));
          const plain = await Crypto.aesDecryptAsync(sealed, key, {
            output: "bytes",
            additionalData: await updatesBinding(),
          });
          return decodeServerUpdateRequests(JSON.parse(asciiText(plain)));
        } catch {
          await FileSystem.deleteAsync(file, { idempotent: true });
          return null;
        }
      }),
    writeUpdateRequests: (requests) =>
      updatesInOrder(null, undefined, async () => {
        const key = await cacheKey();
        if (!key) return;
        const sealed = await Crypto.aesEncryptAsync(asciiBytes(asciiJson(requests)), key, {
          additionalData: await updatesBinding(),
        });
        const { folder, file, next } = await updatesPaths();
        await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
        await FileSystem.writeAsStringAsync(next, await sealed.combined("base64"));
        await FileSystem.deleteAsync(file, { idempotent: true });
        await FileSystem.moveAsync({ from: next, to: file });
      }),
    read: (serverId) =>
      inOrder(serverId, null, async () => {
        const value = await readFile(serverId, decodeCachedServer, "server");
        if (!value || !history) return value;
        await importMain(serverId, value);
        const metadata = { ...value, conversations: [] };
        if (importedMain.has(serverId) && value.conversations.length) {
          const key = await cacheKey();
          if (key) await writeServerFile(serverId, key, metadata).catch(() => undefined);
        }
        return metadata;
      }),
    readHosts: () => open(null, decodeCachedHosts),
    readHints: (serverId) =>
      open(
        serverId,
        (value) => {
          if (!isDynamicRecord(value) || value.format !== FORMAT) throw new Error("The hints file is invalid.");
          return decodePeerHints(value.hints);
        },
        "hints",
      ),
    writeHints: (serverId, hints) =>
      hintsInOrder(serverId, undefined, async () => {
        const key = await cacheKey();
        if (key) await seal(serverId, key, asciiJson({ format: FORMAT, hints }), "hints");
      }),
    writeHosts: (hosts) =>
      inOrder(null, undefined, async () => {
        const key = await cacheKey();
        if (key) await seal(null, key, asciiJson({ format: FORMAT, hosts }));
      }),
    write: (serverId, value) =>
      inOrder(serverId, false, async () => {
        const key = await cacheKey();
        if (!key) return false;
        if (history && !importedMain.has(serverId))
          await importMain(serverId, await readFile(serverId, decodeCachedServer, "server"));
        if (history && !importedMain.has(serverId)) return false;
        if (history) value = { ...value, conversations: [] };
        await writeServerFile(serverId, key, value);
        return true;
      }),
    readSessions: (serverId) =>
      sessionsInOrder(serverId, null, async () => {
        const value = await readFile(serverId, decodeCachedSessions, "sessions");
        if (!value || !history) return value;
        await importTasks(serverId, value);
        const metadata = { ...value, pages: [] };
        if (importedTasks.has(serverId) && value.pages.length) {
          const key = await cacheKey();
          if (key)
            await seal(serverId, key, asciiJson({ format: FORMAT, ...metadata }), "sessions").catch(() => undefined);
        }
        return metadata;
      }),
    writeSessions: (serverId, value) =>
      sessionsInOrder(serverId, false, async () => {
        const key = await cacheKey();
        if (!key) return false;
        if (history && !importedTasks.has(serverId))
          await importTasks(serverId, await readFile(serverId, decodeCachedSessions, "sessions"));
        if (history && !importedTasks.has(serverId)) return false;
        if (history) value = { ...value, pages: [] };
        await seal(serverId, key, asciiJson({ format: FORMAT, ...boundSessions(value) }), "sessions");
        return true;
      }),
    remove: (serverId) =>
      Promise.all([
        history?.removeServer(serverId),
        inOrder(serverId, undefined, async () => {
          const { file, next } = await paths(serverId);
          await FileSystem.deleteAsync(file, { idempotent: true });
          await FileSystem.deleteAsync(next, { idempotent: true });
        }),
        hintsInOrder(serverId, undefined, async () => {
          const { file, next } = await paths(serverId, "hints");
          await FileSystem.deleteAsync(file, { idempotent: true });
          await FileSystem.deleteAsync(next, { idempotent: true });
        }),
        sessionsInOrder(serverId, undefined, async () => {
          const { file, next } = await paths(serverId, "sessions");
          await FileSystem.deleteAsync(file, { idempotent: true });
          await FileSystem.deleteAsync(next, { idempotent: true });
        }),
      ]).then(() => undefined),
    retain: (serverIds) =>
      Promise.all([
        history?.retainServers(serverIds),
        inOrder(null, undefined, async () => {
          const folder = `${root}${await account}/`;
          if (!(await FileSystem.getInfoAsync(folder)).exists) return;
          const kept = new Set(
            [
              HOSTS_NAME,
              UPDATES_NAME,
              ...serverIds.map(segment),
              ...serverIds.map((id) => `${HINTS_PREFIX}${segment(id)}`),
              ...serverIds.map((id) => `${SESSIONS_PREFIX}${segment(id)}`),
            ].flatMap((name) => [`${name}.bin`, `${name}.next.bin`]),
          );
          for (const name of await FileSystem.readDirectoryAsync(folder))
            if (!kept.has(name)) await FileSystem.deleteAsync(`${folder}${name}`, { idempotent: true });
        }),
      ]).then(() => undefined),
  };
}

/** Other signed-in accounts still use the key and their own folders. */
export async function deleteWorkspaceCache(scope: string): Promise<void> {
  return purge(scope, async () => {
    const root = rootDirectory();
    if (!root) return;
    try {
      const account = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, scope);
      await Promise.all([
        deleteChatHistoryForAccount(root, account),
        FileSystem.deleteAsync(`${root}${account}/`, { idempotent: true }),
      ]);
    } catch {
      // The full cleanup removes any remaining encrypted files on the last sign-out.
    }
  });
}

/** Deletes the cache of every account and its key, such as on sign-out. A file left behind cannot be read. */
export async function deleteWorkspaceCaches(): Promise<void> {
  return purge(null, async () => {
    await deleteChatHistory().catch(() => undefined);
    await deleteCacheKey().catch(() => undefined);
    const root = rootDirectory();
    if (root) await FileSystem.deleteAsync(root, { idempotent: true }).catch(() => undefined);
  });
}
