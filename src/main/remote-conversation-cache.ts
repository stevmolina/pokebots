import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import type { ConversationMessage, ConversationPage } from "@pokebots/contracts/ipc";
import { isAgentTasksSnapshot, isConversationSnapshot } from "@pokebots/contracts/ipc";
import { isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";
import { TEAM_API_ROUTES } from "@pokebots/contracts/team-api-routes";
import { AGENT_TASKS_SUMMARIES_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-summaries-v1";
import { AGENT_TASKS_SUMMARY_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-summary-v1";
import { AGENT_TASKS_ROUTES } from "@pokebots/contracts/team-protocol/agent-tasks-v1";
import { AGENT_THREADS_ROUTES } from "@pokebots/contracts/team-protocol/agent-threads-v1";
import { CHAT_HISTORY_ROUTES } from "@pokebots/contracts/team-protocol/chat-history-v1";
import { CONTEXT_RESET_ROUTES } from "@pokebots/contracts/team-protocol/context-reset-v1";
import { MESSAGE_DELETE_ROUTES } from "@pokebots/contracts/team-protocol/message-delete-v1";
import { Effect, Semaphore } from "effect";
import { decodeConversationPageFromHost } from "./remote-conversation-decoding";

// The newest page of each chat of a joined server that this computer already read, so a click on the
// agent shows the chat at once: also on a slow link, after a server switch, after a restart of the
// app and while the host is offline. The live page then replaces it. The host stays the source of
// truth: a saved page is only for display, and it never says that something runs or waits.
//
// The rules of `remote-picture-cache.ts` hold here too. A copy skips the host's check of the account,
// so the copies are of one account only, and they are deleted on sign-out, when the server leaves the
// list, and when the host ends access. A copy is message text, so it is also encrypted on disk with
// the system keyring. Without the keyring, the copies stay in memory.
//
// Each change of the state is at the call. The disk follows: a write that started before a delete
// stores nothing after it, and a read misses while a delete is not complete.

/** The chats that one server keeps, and the side threads. The oldest copies go first. */
const CHATS_PER_SERVER = 60;
const DISK_BYTES_PER_SERVER = 16 * 1024 * 1024;
const MEMORY_BYTES = 32 * 1024 * 1024;
/** A larger page loses its oldest messages. */
const CHAT_BYTES = 1024 * 1024;
const EXPIRES_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
/** A busy chat is read again for each change. The disk gets the last page of such a series. */
const WRITE_DELAY_MS = 1_000;
/** A thread at work sends its whole conversation for each change. The copy gets the last one of a series. */
const UPDATE_DELAY_MS = 1_000;
const FILE_VERSION = 1;

export interface SavedConversationKey {
  /** The signed-in account. A copy of one account is never shown to another. */
  account: string;
  serverId: string;
  agentId: string;
  /** A side thread of the agent, or null for the agent's own chat. */
  taskId: string | null;
}

/** Encrypts with the system keyring. It throws, or `available` is false, when there is none. */
export interface SavedConversationCipher {
  available: () => boolean;
  encrypt: (value: string) => Buffer;
  decrypt: (value: Buffer) => string;
}

/** The state before a read of the host. A page is saved only while it is the same. */
export interface SavedConversationTicket {
  key: SavedConversationKey;
  epoch: number;
  server: number;
  agent: number;
  order: number;
}

interface SavedConversation {
  key: SavedConversationKey;
  page: ConversationPage;
  bytes: number;
  savedAt: number;
}

/** One copy in a list of them. It gives null when it is gone. */
export interface SavedConversationEntry {
  id: string;
  open: () => Effect.Effect<Pick<SavedConversation, "key" | "page"> | null>;
}

interface UnsavedConversation {
  ticket: SavedConversationTicket;
  text: string;
}

/** What a delete that is not complete covers. A null field covers all. */
interface PendingDelete {
  serverId: string | null;
  agentId: string | null;
  /** Undefined covers the agent's chat and all its side threads. */
  taskId: string | null | undefined;
}

export class RemoteConversationCache {
  readonly #root: string;
  readonly #cipher: SavedConversationCipher | null;
  // One change of the directory at a time, so a delete cannot run between the check and the write.
  readonly #changes = Semaphore.makeUnsafe(1);
  readonly #memory = new Map<string, SavedConversation>();
  #memoryBytes = 0;
  readonly #unsaved = new Map<string, UnsavedConversation>();
  /** The newest content that an event gave for each copy, until `UPDATE_DELAY_MS` after the first one. */
  readonly #updates = new Map<string, { ticket: SavedConversationTicket; page: ConversationPage }>();
  readonly #deletes = new Set<PendingDelete>();
  #epoch = 0;
  /** The agents of each server at the last `keepAgents`, because the same list comes often. */
  readonly #rosters = new Map<string, ReadonlySet<string>>();
  /** Per server and agent, all its side threads at the last complete list. */
  readonly #threads = new Map<string, Map<string, ReadonlySet<string>>>();
  readonly #serverGenerations = new Map<string, number>();
  /** Per server, the generation of each agent that had a ticket. */
  readonly #agentGenerations = new Map<string, Map<string, number>>();
  /** The start order of the read that gave each saved page: an older read does not replace a newer one. */
  readonly #savedOrders = new Map<string, number>();
  #order = 0;
  /** The account whose directory is the only one in the root. */
  #account: string | null = null;
  #writeScheduled = false;

  constructor(root: string, cipher: SavedConversationCipher | null) {
    this.#root = root;
    this.#cipher = cipher;
  }

  /** Take it before the read of the host starts. */
  ticket(key: SavedConversationKey): SavedConversationTicket {
    this.#order += 1;
    return {
      key,
      epoch: this.#epoch,
      server: this.#serverGenerations.get(key.serverId) ?? 0,
      agent: this.#agentGeneration(key.serverId, key.agentId),
      order: this.#order,
    };
  }

  /**
   * Keeps a page that the host gave. The next `read` has it. The returned Effect writes it to the disk
   * a moment later, together with the other new pages.
   */
  save(ticket: SavedConversationTicket, page: ConversationPage): Effect.Effect<void> {
    const cacheKey = memoryKey(ticket.key);
    if (!this.#isCurrent(ticket) || ticket.order < (this.#savedOrders.get(cacheKey) ?? 0)) return Effect.void;
    // The read of a thread that was deleted since.
    if (this.#isGoneThread(ticket.key)) return Effect.void;
    const { page: settled, text } = boundedPage(settledPage(page));
    this.#savedOrders.set(cacheKey, ticket.order);
    this.#remember({ key: ticket.key, page: settled, bytes: text.length, savedAt: Date.now() });
    if (!this.#canPersist()) return Effect.void;
    this.#unsaved.set(cacheKey, { ticket, text });
    if (this.#writeScheduled) return Effect.void;
    this.#writeScheduled = true;
    return Effect.sleep(WRITE_DELAY_MS).pipe(Effect.andThen(this.flush()));
  }

  /**
   * Puts the content that an event gave in the place of an existing copy. A chat without a copy gets
   * none: nobody opened it here.
   */
  update(key: SavedConversationKey, page: ConversationPage): Effect.Effect<void> {
    const waiting = this.#updates.size > 0;
    this.#updates.set(memoryKey(key), { ticket: this.ticket(key), page });
    return waiting
      ? Effect.void
      : Effect.sleep(UPDATE_DELAY_MS).pipe(Effect.andThen(Effect.suspend(() => this.#applyUpdates())));
  }

  /** With `now`, the pages go to the disk at the next `flush` and not after their own wait. */
  #applyUpdates(now = false): Effect.Effect<void> {
    const updates = [...this.#updates.values()];
    this.#updates.clear();
    return Effect.forEach(
      updates,
      ({ ticket, page }) =>
        this.hasCopy(ticket.key).pipe(
          Effect.flatMap((has) => {
            const write = has ? this.save(ticket, page) : Effect.void;
            return now ? Effect.void : write;
          }),
        ),
      { concurrency: "unbounded", discard: true },
    );
  }

  /** Whether there is a copy of this chat, without a read of it. */
  hasCopy(key: SavedConversationKey): Effect.Effect<boolean> {
    if (this.#memory.has(memoryKey(key))) return Effect.succeed(true);
    if (!this.#canPersist()) return Effect.succeed(false);
    const file = join(this.#serverDirectory(hash(key.account), key.serverId), fileName(key));
    return Effect.tryPromise(() => stat(file)).pipe(
      Effect.as(true),
      Effect.catch(() => Effect.succeed(false)),
    );
  }

  /** The copies of one server, the newest first. Each one is read only when it is opened. */
  copies(account: string, serverId: string): Effect.Effect<SavedConversationEntry[]> {
    const inMemory = [...this.#memory.values()]
      .filter(({ key }) => key.account === account && key.serverId === serverId)
      .reverse();
    const own = new Set(inMemory.map(({ key }) => fileName(key)));
    const entries = inMemory.map(({ key }) => ({
      id: fileName(key),
      open: () => Effect.sync(() => this.#memory.get(memoryKey(key)) ?? null),
    }));
    const cipher = this.#cipher;
    if (!cipher || !this.#canPersist()) return Effect.succeed(entries);
    const directory = this.#serverDirectory(hash(account), serverId);
    return Effect.tryPromise(async () => (await filesByAge(directory)).map(({ name }) => name)).pipe(
      Effect.catch(() => Effect.succeed([])),
      Effect.map((files) => [
        ...entries,
        ...files
          .filter((name) => !own.has(name) && !name.endsWith(".tmp"))
          .map((name) => ({
            id: name,
            // It does not go to the memory: nobody looks at this chat.
            open: () =>
              Effect.tryPromise(async () => {
                const text = cipher.decrypt(await readFile(join(directory, name)));
                const saved = decodeSavedFile(text, account);
                return saved?.key.serverId === serverId ? saved : null;
              }).pipe(Effect.catch(() => Effect.succeed(null))),
          })),
      ]),
    );
  }

  /** The saved page, or null. A file that is old, cannot be decrypted or has no valid page is a miss. */
  readonly read = Effect.fn("RemoteConversations.read")(function* (
    this: RemoteConversationCache,
    key: SavedConversationKey,
  ) {
    const cacheKey = memoryKey(key);
    const hit = this.#memory.get(cacheKey);
    if (hit) {
      if (Date.now() - hit.savedAt > EXPIRES_AFTER_MS) return null;
      // Refresh LRU position.
      this.#memory.delete(cacheKey);
      this.#memory.set(cacheKey, hit);
      return hit.page;
    }
    const cipher = this.#cipher;
    if (!cipher || this.#isDeleting(key) || this.#isGone(key) || !this.#canPersist()) return null;
    const ticket = this.ticket(key);
    const saved = yield* Effect.tryPromise(async () => {
      const bytes = await readFile(join(this.#serverDirectory(hash(key.account), key.serverId), fileName(key)));
      const file = decodeSavedFile(cipher.decrypt(bytes), key.account);
      return file && memoryKey(file.key) === cacheKey ? file : null;
    }).pipe(Effect.catch(() => Effect.succeed(null)));
    if (!saved || !this.#isCurrent(ticket) || this.#isGone(key)) return null;
    // A live read can be saved while the file was read.
    const newer = this.#memory.get(cacheKey);
    if (newer) return newer.page;
    this.#remember(saved);
    return saved.page;
  });

  /**
   * Deletes one chat of an agent, or with no `taskId` all chats of the agent. The state changes at the
   * call; the returned Effect deletes the files. The same holds for the methods below.
   */
  forgetAgent(serverId: string, agentId: string, taskId?: string | null): Effect.Effect<void> {
    this.#raiseAgentGeneration(serverId, agentId);
    return this.#delete({ serverId, agentId, taskId }, async () => {
      const own = `${hash(agentId)}.`;
      for (const directory of await this.#serverDirectories(serverId))
        for (const name of await names(directory))
          if (taskId === undefined ? name.startsWith(own) : name === chatFileName(agentId, taskId))
            await rm(join(directory, name), { force: true });
    });
  }

  /** Deletes the chats of the agents that the server no longer has. */
  keepAgents(serverId: string, agentIds: readonly string[]): Effect.Effect<void> {
    const previous = this.#rosters.get(serverId);
    const kept = new Set(agentIds);
    this.#rosters.set(serverId, kept);
    if (previous?.size === kept.size && [...previous].every((agentId) => kept.has(agentId))) return Effect.void;
    for (const agentId of this.#agentGenerations.get(serverId)?.keys() ?? [])
      if (!kept.has(agentId)) this.#raiseAgentGeneration(serverId, agentId);
    for (const [cacheKey, { key }] of this.#memory)
      if (key.serverId === serverId && !kept.has(key.agentId)) this.#drop(cacheKey);
    const prefixes = new Set(agentIds.map(hash));
    return this.#changeFiles(async () => {
      for (const directory of await this.#serverDirectories(serverId))
        for (const name of await names(directory))
          if (!prefixes.has(name.split(".", 1)[0] ?? "")) await rm(join(directory, name), { force: true });
    }).pipe(Effect.ignore);
  }

  /** Deletes the side threads of an agent that a complete list of them no longer has. */
  keepThreads(serverId: string, agentId: string, taskIds: readonly string[]): Effect.Effect<void> {
    const agents = this.#threads.get(serverId) ?? new Map<string, ReadonlySet<string>>();
    this.#threads.set(serverId, agents);
    const previous = agents.get(agentId);
    const kept = new Set(taskIds);
    agents.set(agentId, kept);
    // The list comes for each change of a thread. Only one that lost a thread has work.
    if (previous && [...previous].every((taskId) => kept.has(taskId))) return Effect.void;
    const gone = (key: SavedConversationKey) =>
      key.serverId === serverId && key.agentId === agentId && key.taskId !== null && !kept.has(key.taskId);
    for (const [cacheKey, { key }] of this.#memory) if (gone(key)) this.#drop(cacheKey);
    for (const [cacheKey, { ticket }] of this.#unsaved) if (gone(ticket.key)) this.#unsaved.delete(cacheKey);
    const own = `${hash(agentId)}.`;
    const keptNames = new Set(taskIds.map((taskId) => chatFileName(agentId, taskId)));
    return this.#changeFiles(async () => {
      for (const directory of await this.#serverDirectories(serverId))
        for (const name of await names(directory))
          if (name.startsWith(own) && name.endsWith(".thread") && !keptNames.has(name))
            await rm(join(directory, name), { force: true });
    }).pipe(Effect.ignore);
  }

  /** A list that can leave threads out says nothing about a thread that it does not have. */
  forgetThreadList(serverId: string, agentId: string): void {
    this.#threads.get(serverId)?.delete(agentId);
  }

  #isGoneThread({ serverId, agentId, taskId }: SavedConversationKey): boolean {
    const threads = this.#threads.get(serverId)?.get(agentId);
    return taskId !== null && threads !== undefined && !threads.has(taskId);
  }

  /** The last list of the host does not have it. Its file can still be there for a moment. */
  #isGone(key: SavedConversationKey): boolean {
    const agents = this.#rosters.get(key.serverId);
    return this.#isGoneThread(key) || (agents !== undefined && !agents.has(key.agentId));
  }

  /** Deletes the chats of one server. */
  forget(serverId: string): Effect.Effect<void> {
    this.#serverGenerations.set(serverId, (this.#serverGenerations.get(serverId) ?? 0) + 1);
    this.#agentGenerations.delete(serverId);
    this.#rosters.delete(serverId);
    this.#threads.delete(serverId);
    return this.#delete({ serverId, agentId: null, taskId: undefined }, async () => {
      for (const directory of await this.#serverDirectories(serverId))
        await rm(directory, { recursive: true, force: true });
    });
  }

  /** Deletes the chats of all servers, as after a sign-out. */
  clear(): Effect.Effect<void> {
    this.#epoch += 1;
    this.#account = null;
    this.#agentGenerations.clear();
    this.#rosters.clear();
    this.#threads.clear();
    this.#serverGenerations.clear();
    return this.#delete({ serverId: null, agentId: null, taskId: undefined }, () =>
      rm(this.#root, { recursive: true, force: true }),
    );
  }

  /** Writes all that waits to the disk now, before the app stops. */
  finish(): Effect.Effect<void> {
    return Effect.suspend(() => this.#applyUpdates(true)).pipe(Effect.andThen(this.flush()));
  }

  /** Writes the new pages to the disk now. A failure keeps no copy. */
  flush(): Effect.Effect<void> {
    return Effect.suspend(() => {
      this.#writeScheduled = false;
      const cipher = this.#cipher;
      const unsaved = [...this.#unsaved.values()];
      this.#unsaved.clear();
      if (!cipher || unsaved.length === 0) return Effect.void;
      return this.#changeFiles(async () => {
        const directories = new Set<string>();
        for (const { ticket, text } of unsaved) {
          if (!this.#isCurrent(ticket) || this.#isGoneThread(ticket.key)) continue;
          const { key } = ticket;
          const account = hash(key.account);
          await this.#keepOnly(account);
          const directory = this.#serverDirectory(account, key.serverId);
          await mkdir(directory, { recursive: true, mode: 0o700 });
          const bytes = cipher.encrypt(encodeSavedFile(key, text));
          const temporary = join(directory, `${randomUUID()}.tmp`);
          try {
            await writeFile(temporary, bytes, { mode: 0o600 });
            // A delete that started during the write waits for this permit, then removes the file.
            await rename(temporary, join(directory, fileName(key)));
          } finally {
            await rm(temporary, { force: true });
          }
          directories.add(directory);
        }
        for (const directory of directories) await prune(directory);
      }).pipe(Effect.ignore);
    });
  }

  #canPersist(): boolean {
    try {
      return this.#cipher?.available() ?? false;
    } catch {
      return false;
    }
  }

  #agentGeneration(serverId: string, agentId: string): number {
    const agents = this.#agentGenerations.get(serverId) ?? new Map<string, number>();
    this.#agentGenerations.set(serverId, agents);
    const generation = agents.get(agentId) ?? 0;
    agents.set(agentId, generation);
    return generation;
  }

  #raiseAgentGeneration(serverId: string, agentId: string): void {
    const generation = this.#agentGeneration(serverId, agentId) + 1;
    this.#agentGenerations.get(serverId)?.set(agentId, generation);
  }

  #isCurrent(ticket: SavedConversationTicket): boolean {
    const { serverId, agentId } = ticket.key;
    return (
      ticket.epoch === this.#epoch &&
      ticket.server === (this.#serverGenerations.get(serverId) ?? 0) &&
      ticket.agent === (this.#agentGenerations.get(serverId)?.get(agentId) ?? 0)
    );
  }

  #isDeleting(key: SavedConversationKey): boolean {
    for (const pending of this.#deletes) if (covers(pending, key)) return true;
    return false;
  }

  /** Forgets the pages in memory now, then deletes the files. A read misses until the files are gone. */
  #delete(pending: PendingDelete, remove: () => Promise<void>): Effect.Effect<void> {
    for (const [cacheKey, { key }] of this.#memory) if (covers(pending, key)) this.#drop(cacheKey);
    for (const [cacheKey, { ticket }] of this.#unsaved) if (covers(pending, ticket.key)) this.#unsaved.delete(cacheKey);
    this.#deletes.add(pending);
    return this.#changeFiles(remove).pipe(
      // After a failure the files can still be there, so reads miss them until the app stops.
      Effect.tap(() => Effect.sync(() => this.#deletes.delete(pending))),
      Effect.ignore,
    );
  }

  /** The stop of the app waits for a change that started, so a delete is never cut off. */
  #changeFiles(change: () => Promise<void>) {
    return Effect.uninterruptible(this.#changes.withPermit(Effect.tryPromise(change)));
  }

  #drop(cacheKey: string): void {
    const saved = this.#memory.get(cacheKey);
    if (!saved) return;
    this.#memory.delete(cacheKey);
    this.#savedOrders.delete(cacheKey);
    this.#memoryBytes -= saved.bytes;
  }

  #remember(saved: SavedConversation): void {
    const cacheKey = memoryKey(saved.key);
    const previous = this.#memory.get(cacheKey);
    if (previous) {
      this.#memory.delete(cacheKey);
      this.#memoryBytes -= previous.bytes;
    }
    this.#memory.set(cacheKey, saved);
    this.#memoryBytes += saved.bytes;
    const alike = [...this.#memory].filter(
      ([, { key }]) => key.serverId === saved.key.serverId && (key.taskId === null) === (saved.key.taskId === null),
    );
    for (const [oldest] of alike.slice(0, Math.max(0, alike.length - CHATS_PER_SERVER))) this.#drop(oldest);
    for (const oldest of this.#memory.keys()) {
      if (this.#memoryBytes <= MEMORY_BYTES) break;
      this.#drop(oldest);
    }
  }

  #serverDirectory(account: string, serverId: string): string {
    return join(this.#root, account, hash(serverId));
  }

  async #serverDirectories(serverId: string): Promise<string[]> {
    return (await names(this.#root)).map((account) => this.#serverDirectory(account, serverId));
  }

  /** Once for each account that writes: removes the directories of other accounts, and the old files. */
  async #keepOnly(account: string): Promise<void> {
    if (this.#account === account) return;
    for (const entry of await names(this.#root))
      if (entry !== account) await rm(join(this.#root, entry), { recursive: true, force: true });
    for (const server of await names(join(this.#root, account))) await prune(join(this.#root, account, server));
    this.#account = account;
  }
}

/** What one request to a host does to the saved chats. */
export type SavedConversationRoute =
  | { kind: "read"; agentId: string; taskId: string | null }
  | { kind: "delete"; agentId: string; taskId: string | null | undefined };

const AGENT_PATH = /^\/v1\/agents\/([^/]+)(\/conversation-page)?$/u;
/** The size of the page that a chat opens with. A smaller page is not the chat. */
const CHAT_PAGE_LIMIT = 50;

/** Null for a request that neither gives the newest page of a chat nor deletes messages. */
export function savedConversationRoute(
  path: string,
  init: { method?: string | undefined; body?: unknown },
): SavedConversationRoute | null {
  const method = init.method ?? (init.body === undefined ? "GET" : "POST");
  const [pathname = path, search] = path.split("?", 2);
  const agentPath = AGENT_PATH.exec(pathname);
  if (agentPath?.[1]) {
    const agentId = decodeURIComponent(agentPath[1]);
    if (!agentPath[2]) return method === "DELETE" ? { kind: "delete", agentId, taskId: undefined } : null;
    const query = new URLSearchParams(search);
    const newest = !query.has("before") && !query.has("around");
    return method === "GET" && newest && Number(query.get("limit")) >= CHAT_PAGE_LIMIT
      ? { kind: "read", agentId, taskId: null }
      : null;
  }
  const { body } = init;
  if (method !== "POST" || !isDynamicRecord(body) || !isString(body.agentId)) return null;
  const { agentId, taskId } = body;
  switch (pathname) {
    case AGENT_TASKS_ROUTES.read:
      return isString(taskId) ? { kind: "read", agentId, taskId } : null;
    case MESSAGE_DELETE_ROUTES.task:
    case AGENT_THREADS_ROUTES.delete:
      return isString(taskId) ? { kind: "delete", agentId, taskId } : null;
    case MESSAGE_DELETE_ROUTES.agent:
      return { kind: "delete", agentId, taskId: null };
    case CHAT_HISTORY_ROUTES.agentDelete:
    case CONTEXT_RESET_ROUTES.clear:
      return { kind: "delete", agentId, taskId: undefined };
    default:
      return null;
  }
}

/** The agents in an answer of `GET /v1/agents`, or null for another request. */
export function savedConversationRoster(path: string, method: string | undefined, answer: unknown): string[] | null {
  if (path !== TEAM_API_ROUTES.agents.all || (method ?? "GET") !== "GET" || !Array.isArray(answer)) return null;
  return answer.flatMap((agent: unknown) => (isDynamicRecord(agent) && isString(agent.id) ? [agent.id] : []));
}

/** The side threads in a list of them. `complete` is false when the host can have left some out. */
export interface SavedThreadList {
  agentId: string;
  taskIds: string[];
  complete: boolean;
}

/** The thread lists in the decoded answer of a request or in an event. None for another answer. */
export function savedThreadLists(answer: unknown): SavedThreadList[] {
  // `agent-tasks/summaries` gives the lists of many agents.
  const answers = isDynamicRecord(answer) && Array.isArray(answer.agents) ? answer.agents : [answer];
  return answers.flatMap((item) => savedThreadList(item) ?? []);
}

function savedThreadList(answer: unknown): SavedThreadList | null {
  // `agent-tasks/summary` gives the list with other lists of the same threads.
  const snapshot = isDynamicRecord(answer) && "snapshot" in answer ? answer.snapshot : answer;
  if (!isAgentTasksSnapshot(snapshot)) return null;
  const { agentId, tasks } = snapshot;
  // The host sends the open threads first and stops at this number.
  return { agentId, taskIds: tasks.map((task) => task.id), complete: tasks.length < INPUT_LIMITS.agentTasks };
}

export function isThreadListRoute(path: string): boolean {
  return (
    path === AGENT_TASKS_ROUTES.list ||
    path === AGENT_TASKS_SUMMARY_ROUTES.summary ||
    path === AGENT_TASKS_SUMMARIES_ROUTES.list
  );
}

/**
 * The page in the decoded answer of a `read` route. The read of a side thread gives its newest messages.
 * An answer of another shape is not saved, and the read itself goes on.
 */
export function savedConversationPage(answer: unknown): ConversationPage | null {
  if (isDynamicRecord(answer) && "pageInfo" in answer) {
    try {
      return decodeConversationPageFromHost(answer);
    } catch {
      return null;
    }
  }
  if (!isConversationSnapshot(answer)) return null;
  const { agentId, threadId, activeTurnId, revision, messages } = answer;
  return {
    agentId,
    threadId,
    activeTurnId,
    revision,
    messages,
    references: {},
    pageInfo: { hasOlder: false, olderCursor: null },
  };
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

function memoryKey(key: SavedConversationKey): string {
  return JSON.stringify([key.account, key.serverId, key.agentId, key.taskId]);
}

/** The agent is first in the name, so a delete finds all chats of the agent. */
function chatFileName(agentId: string, taskId: string | null): string {
  return taskId === null ? `${hash(agentId)}.chat` : `${hash(agentId)}.${hash(taskId)}.thread`;
}

function fileName(key: SavedConversationKey): string {
  return chatFileName(key.agentId, key.taskId);
}

function covers(pending: PendingDelete, key: SavedConversationKey): boolean {
  return (
    (pending.serverId === null || pending.serverId === key.serverId) &&
    (pending.agentId === null || pending.agentId === key.agentId) &&
    (pending.taskId === undefined || pending.taskId === key.taskId)
  );
}

/** The entries of a directory. One that does not exist has none. */
async function names(directory: string): Promise<string[]> {
  try {
    return await readdir(directory);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
    throw error;
  }
}

function encodeSavedFile(key: SavedConversationKey, page: string): string {
  const { serverId, agentId, taskId } = key;
  return `${JSON.stringify({ version: FILE_VERSION, serverId, agentId, taskId, savedAt: Date.now() })}\n${page}`;
}

/** Null for a file that is old. A page that is not valid throws. */
function decodeSavedFile(text: string, account: string): SavedConversation | null {
  const end = text.indexOf("\n");
  const header = JSON.parse(text.slice(0, end));
  if (
    !isDynamicRecord(header) ||
    header.version !== FILE_VERSION ||
    !isString(header.serverId) ||
    !isString(header.agentId) ||
    !(header.taskId === null || isString(header.taskId)) ||
    !isNumber(header.savedAt) ||
    Date.now() - header.savedAt > EXPIRES_AFTER_MS
  )
    return null;
  const { serverId, agentId, taskId, savedAt } = header;
  const body = text.slice(end + 1);
  const page = settledPage(decodeConversationPageFromHost(JSON.parse(body)));
  if (page.agentId !== agentId) return null;
  return { key: { account, serverId, agentId, taskId }, page, bytes: body.length, savedAt };
}

/** The files of a directory, the newest first. */
async function filesByAge(directory: string): Promise<{ name: string; time: number; size: number }[]> {
  const files = await Promise.all(
    (await names(directory)).map(async (name) => {
      const file = await stat(join(directory, name)).catch(() => null);
      return { name, time: file?.mtimeMs ?? 0, size: file?.size ?? 0 };
    }),
  );
  return files.sort((left, right) => right.time - left.time);
}

/** Removes the files that are too old, then the oldest ones over the limits. */
async function prune(directory: string): Promise<void> {
  const files = await filesByAge(directory);
  const counts = { chat: 0, thread: 0 };
  let bytes = 0;
  for (const { name, time, size } of files) {
    const kind = name.endsWith(".chat") ? "chat" : name.endsWith(".thread") ? "thread" : null;
    if (kind) counts[kind] += 1;
    bytes += size;
    if (
      !kind ||
      counts[kind] > CHATS_PER_SERVER ||
      bytes > DISK_BYTES_PER_SERVER ||
      Date.now() - time > EXPIRES_AFTER_MS
    )
      await rm(join(directory, name), { force: true });
  }
}

/** The page with fewer of its oldest messages when it is too large, and its text. */
function boundedPage(page: ConversationPage): { page: ConversationPage; text: string } {
  let current = page;
  let text = JSON.stringify(current);
  while (text.length > CHAT_BYTES && current.messages.length > 1) {
    const messages = current.messages.slice(Math.ceil(current.messages.length / 2));
    current = { ...current, messages, references: {}, pageInfo: { ...current.pageInfo, hasOlder: true } };
    text = JSON.stringify(current);
  }
  return { page: current, text };
}

/**
 * A page that says nothing about now: no running turn, no question that waits for an answer, no work
 * in progress and no unread count. Only the live page can say these.
 */
function settledPage(page: ConversationPage): ConversationPage {
  const { readState: _, ...rest } = page;
  return { ...rest, activeTurnId: null, messages: page.messages.flatMap(settledMessage) };
}

function settledMessage(message: ConversationMessage): ConversationMessage[] {
  const { questionPrompt, exchange } = message;
  if (questionPrompt && questionPrompt.resolution === null) return [];
  const streaming = message.status === "streaming";
  // A picture that is not made yet has no file to show.
  if (streaming && (message.imageGeneration || message.videoGeneration)) return [];
  const subagents = message.subagents?.filter((subagent) => subagent.status !== "running");
  if (message.subagents?.length && !subagents?.length) return [];
  const waits = exchange?.deliveries.some(
    ({ status }) => status === "queued" || status === "starting" || status === "running",
  );
  if (!streaming && !waits && subagents?.length === message.subagents?.length) return [message];
  return [
    {
      ...message,
      status: streaming ? "completed" : message.status,
      ...(subagents ? { subagents } : {}),
      // The chat shows a teammate at work for each request that still waits for its answer.
      ...(exchange && waits ? { exchange: { ...exchange, expectsReply: false } } : {}),
    },
  ];
}
