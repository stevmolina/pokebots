import {
  type AgentEvent,
  type ConversationMessage,
  type ConversationPage,
  openExchangesOutside,
} from "@pokebots/contracts/ipc";

import { replaceEqualDeep } from "@tanstack/react-query";

type Delta = Extract<AgentEvent, { type: "conversation-delta" }>;
export interface MobileConversation extends ConversationPage {
  olderLoading: boolean;
  olderError: boolean;
  /** The window was loaded around a searched message and does not reach the latest message. */
  detached: boolean;
}
type ReadPage = (cursor?: string) => Promise<ConversationPage>;
/** The size of the window that the store keeps for a chat that nobody reads. */
const KEPT_MESSAGES = 50;

function deltaMessage(event: Delta, text: string): ConversationMessage {
  return {
    id: event.messageId,
    turnId: event.turnId,
    author: "assistant",
    source: "assistant",
    text,
    createdAt: event.createdAt,
    status: "streaming",
    ...(event.itemType ? { itemType: event.itemType } : {}),
  };
}

/** In-memory chat windows. Only subscribers to a changed agent are notified. */
export class MobileConversationStore {
  #entries = new Map<string, MobileConversation>();
  #listeners = new Map<string, Set<() => void>>();
  #indices = new Map<string, Map<string, number>>();
  #deltas = new Map<string, Delta[]>();
  #cancelFrame: (() => void) | null = null;
  #olderLoads = new Map<string, symbol>();
  /**
   * The text that showed during a latest-page read, with the revision before it. The page can be older
   * than this text, so the page takes each piece that is newer than itself again.
   */
  #liveDeltas = new Map<string, { base: number; applied: Delta[] }>();
  #loads = new Map<string, { promise: Promise<ConversationPage>; dirty: boolean; discard: boolean; attach: boolean }>();
  /** The first message and the cursor of the last latest page, where a closed chat can be cut. */
  #latestPages = new Map<string, { firstId: string; pageInfo: ConversationPage["pageInfo"] }>();
  /** Chats whose latest page loaded on the current connection, so events keep them up to date. */
  #upToDate = new Set<string>();
  /** Chats from the phone's cache. The first latest page from the host replaces them, at any revision. */
  #cached = new Set<string>();
  /** Chats the host answered 403 or 404 for. Their saved messages are not shown again. */
  #gone = new Set<string>();

  constructor(private schedule: (flush: () => void) => () => void) {}

  get(agentId: string) {
    return this.#entries.get(agentId);
  }

  isObserved(agentId: string) {
    return Boolean(this.#listeners.get(agentId)?.size);
  }

  /** True when the chat holds the latest messages and the connection has not stopped since they loaded. */
  isUpToDate(agentId: string) {
    return this.#upToDate.has(agentId) && this.get(agentId)?.detached === false;
  }

  /**
   * `current` is this connection. `saved` is a phone copy that is not confirmed. `updating` is a read
   * in flight. `gone` was deleted or refused. A preview is not a saved copy.
   */
  freshness(agentId: string): "empty" | "saved" | "updating" | "current" | "gone" {
    if (this.#gone.has(agentId)) return "gone";
    if (this.#loads.has(agentId)) return "updating";
    const loaded = this.#loaded(agentId);
    if (!loaded || loaded.detached) return "empty";
    return this.isUpToDate(agentId) ? "current" : "saved";
  }

  #notify(agentId: string) {
    for (const listener of this.#listeners.get(agentId) ?? []) listener();
  }

  /** True when the chat already holds `revision` of `threadId` (any thread when omitted), so a page read adds nothing. */
  holdsRevision(agentId: string, revision: number, threadId?: string | null) {
    const entry = this.get(agentId);
    return Boolean(
      entry && !entry.preview && entry.revision >= revision && (threadId === undefined || entry.threadId === threadId),
    );
  }

  /** True for a chat that opens with nothing to show, so a preview is worth its request. */
  wantsPreview(agentId: string) {
    return this.isObserved(agentId) && !this.get(agentId) && !this.#loads.has(agentId);
  }

  /** Shows the newest messages while the full page loads. After that page, or without a read of it, it is dropped. */
  applyPreview(page: ConversationPage) {
    if (!page.preview || this.get(page.agentId) || !this.#loads.has(page.agentId)) return;
    this.#publish(page.agentId, { ...page, olderLoading: false, olderError: false, detached: false });
  }

  /** The loaded messages of a chat. A preview is not a loaded chat: the next page replaces it. */
  #loaded(agentId: string) {
    const entry = this.get(agentId);
    return entry?.preview ? undefined : entry;
  }

  /** A new connection can have missed events, so each chat loads again before it counts as current. */
  markStale() {
    const ids = [...this.#upToDate];
    this.#upToDate.clear();
    for (const id of ids) this.#notify(id);
  }

  /**
   * Keeps an event change for a chat that nobody reads: it loads when it opens, not on each change.
   * Returns true when the chat has a reader, so the caller reads its page now.
   */
  invalidate(agentId: string) {
    if (this.isObserved(agentId)) return true;
    this.#upToDate.delete(agentId);
    return false;
  }

  subscribe(agentId: string, listener: () => void) {
    let listeners = this.#listeners.get(agentId);
    if (!listeners) {
      listeners = new Set();
      this.#listeners.set(agentId, listeners);
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) {
        this.#listeners.delete(agentId);
        const entry = this.get(agentId);
        // A window around a searched message is not the chat that the next reader opens.
        if (entry?.detached) this.remove(agentId);
        else if (entry) this.#publish(agentId, entry);
      }
    };
  }

  /** The host refused this chat. The saved messages go, and the screen says it is gone. */
  lose(agentId: string) {
    this.#gone.add(agentId);
    this.remove(agentId);
  }

  remove(agentId: string) {
    this.#entries.delete(agentId);
    this.#latestPages.delete(agentId);
    this.#upToDate.delete(agentId);
    this.#cached.delete(agentId);
    this.#indices.delete(agentId);
    this.#deltas.delete(agentId);
    this.#loads.delete(agentId);
    this.#liveDeltas.delete(agentId);
    this.#olderLoads.delete(agentId);
    for (const listener of this.#listeners.get(agentId) ?? []) listener();
  }

  /**
   * Takes a message that a member deleted out of the loaded window and the replies' references. A
   * latest page keeps the older loaded messages, so the host's change event alone leaves it shown.
   */
  removeMessage(agentId: string, messageId: string) {
    this.flush();
    // An earlier page can still contain the deleted message or a reply reference.
    const load = this.#loads.get(agentId);
    if (load) load.discard = true;
    const stoppedOlder = this.#olderLoads.delete(agentId);
    const current = this.get(agentId);
    if (!current) return;
    const messages = current.messages.filter((message) => message.id !== messageId);
    if (!stoppedOlder && messages.length === current.messages.length && !(messageId in current.references)) return;
    const { [messageId]: _removed, ...references } = current.references;
    this.#publish(agentId, { ...current, messages, references, olderLoading: false });
  }

  cancelRequests() {
    const loading = [...this.#loads.keys()];
    this.markStale();
    this.#loads.clear();
    this.#liveDeltas.clear();
    this.#olderLoads.clear();
    for (const [id, entry] of this.#entries) {
      if (entry.preview) this.remove(id);
      else if (entry.olderLoading) this.#publish(id, { ...entry, olderLoading: false }, false);
    }
    for (const id of loading) this.#notify(id);
  }

  dispose() {
    this.#cancelFrame?.();
    this.#cancelFrame = null;
    this.#deltas.clear();
    this.cancelRequests();
  }

  #publish(agentId: string, next: MobileConversation, reindex = true) {
    const entry = this.isObserved(agentId) ? next : this.#trim(agentId, next);
    if (!entry) {
      this.remove(agentId);
      return;
    }
    const current = this.get(agentId);
    if (entry === current) return;
    this.#entries.set(agentId, entry);
    if (reindex || entry !== next)
      this.#indices.set(agentId, new Map(entry.messages.map((message, index) => [message.id, index])));
    for (const listener of this.#listeners.get(agentId) ?? []) listener();
  }

  /**
   * Keeps a chat that nobody reads at its last latest page and the messages after it, so it opens
   * at once. The host cursor is opaque, so the store cuts only where a page started. Without that
   * point a long window is dropped and loads again when the chat opens.
   */
  #trim(agentId: string, entry: MobileConversation): MobileConversation | undefined {
    if (entry.messages.length <= KEPT_MESSAGES) return entry;
    const latest = this.#latestPages.get(agentId);
    const first = latest ? entry.messages.findIndex((message) => message.id === latest.firstId) : -1;
    if (!latest || first < 0) return undefined;
    if (first === 0) return entry;
    return {
      ...entry,
      messages: entry.messages.slice(first),
      pageInfo: latest.pageInfo,
      olderLoading: false,
      olderError: false,
    };
  }

  /** Shows a chat from the phone's cache. A loaded chat stays. A chat the host refused stays gone. */
  restore(page: ConversationPage) {
    if (this.#gone.has(page.agentId) || this.#loaded(page.agentId)) return;
    this.applyPage(page);
    this.#cached.add(page.agentId);
  }

  /** The chat as the phone keeps it: the last latest page and the messages after it. A refused chat is not kept. */
  cachedPage(agentId: string, includeSaved = true): ConversationPage | undefined {
    if (this.#gone.has(agentId) || (!includeSaved && this.#cached.has(agentId))) return undefined;
    const current = this.#loaded(agentId);
    const entry = current && !current.detached ? this.#trim(agentId, current) : undefined;
    if (!entry) return undefined;
    const { olderLoading: _loading, olderError: _error, detached: _detached, ...page } = entry;
    return page;
  }

  /** `attach` lets a latest page replace a window around a searched message. */
  applyPage(page: ConversationPage, cursor?: string, attach = false) {
    if (this.#gone.delete(page.agentId)) this.#notify(page.agentId);
    if (cursor) this.flush();
    const current = this.#loaded(page.agentId);
    if (cursor && (!current || current.threadId !== page.threadId || current.pageInfo.olderCursor !== cursor)) return;
    const live = cursor ? undefined : this.#liveDeltas.get(page.agentId);
    if (!cursor && current && page.revision < (live?.base ?? current.revision) && !this.#cached.has(page.agentId))
      return;
    const fromCache = this.#cached.has(page.agentId);
    if (!cursor) this.#cached.delete(page.agentId);
    const sameThread = current?.threadId === page.threadId;
    const indices = sameThread ? this.#indices.get(page.agentId) : undefined;
    const overlap = page.messages.find((message) => indices?.has(message.id));
    // A window around a searched message stays until a latest page meets it or the reader asks for the latest messages.
    if (!cursor && current?.detached && !overlap && !attach) return;
    // A disconnected latest page must not leave an invisible gap in the history.
    const retain = Boolean(sameThread && (cursor || (overlap && (!fromCache || page.revision === current?.revision))));
    const oldMessages = retain && current ? current.messages : [];
    const oldById = new Map(oldMessages.map((message) => [message.id, message]));
    const fetched = page.messages.map((message) => {
      const old = oldById.get(message.id);
      if (!old) return message;
      if (cursor) return old;
      return replaceEqualDeep(old, message);
    });
    const fetchedById = new Map(fetched.map((message) => [message.id, message]));
    const fetchedIds = new Set(fetchedById.keys());
    const first = overlap ? (indices?.get(overlap.id) ?? 0) : 0;
    let messages: ConversationMessage[];
    if (cursor)
      messages = [
        ...fetched.filter((message) => !oldById.has(message.id)),
        ...oldMessages.map((message) =>
          fetchedIds.has(message.id) ? (fetchedById.get(message.id) ?? message) : message,
        ),
      ];
    else {
      messages = [...oldMessages.slice(0, first).filter((message) => !fetchedIds.has(message.id)), ...fetched];
    }
    const newer = (live?.applied ?? []).filter(
      (event) => event.revision > page.revision && event.threadId === page.threadId,
    );
    for (const event of newer) {
      const index = messages.findLastIndex((message) => message.id === event.messageId);
      const message = messages[index];
      // A message that the page does not hold keeps its loaded copy, which has this text.
      if (message && fetchedIds.has(message.id))
        messages[index] = { ...message, text: message.text + event.delta, status: "streaming" };
    }
    const lastNewer = newer.at(-1);
    if (live) live.base = page.revision;
    const next = replaceEqualDeep(current, {
      ...page,
      ...(lastNewer ? { revision: lastNewer.revision, activeTurnId: lastNewer.turnId } : {}),
      ...(cursor && current ? { revision: current.revision, activeTurnId: current.activeTurnId } : {}),
      messages,
      references: { ...(retain ? current?.references : {}), ...page.references },
      pageInfo: !cursor && retain && current && first > 0 ? current.pageInfo : page.pageInfo,
      olderLoading: current?.olderLoading ?? false,
      olderError: false,
      detached: cursor ? (current?.detached ?? false) : false,
    });
    const firstId = page.messages[0]?.id;
    if (!cursor && firstId) this.#latestPages.set(page.agentId, { firstId, pageInfo: page.pageInfo });
    this.#publish(page.agentId, next);
  }

  /**
   * The loaded requests to teammates before the last latest page that a teammate still had open. That
   * page kept them as they were, so the chat reads each one again (#9381).
   */
  openExchangesBeforeLatest(agentId: string): string[] {
    const current = this.get(agentId);
    const firstId = this.#latestPages.get(agentId)?.firstId;
    const first = current && firstId ? current.messages.findIndex((message) => message.id === firstId) : -1;
    return current && first > 0 ? openExchangesOutside(current.messages.slice(0, first), []) : [];
  }

  /** Puts the host's copy of one loaded message in place, from a page around it. The window stays as it is. */
  replaceMessage(page: ConversationPage, messageId: string) {
    this.flush();
    const current = this.#loaded(page.agentId);
    const message = page.messages.find((candidate) => candidate.id === messageId);
    if (!current || !message || current.threadId !== page.threadId || page.revision < current.revision) return;
    const index = current.messages.findIndex((candidate) => candidate.id === messageId);
    if (index < 0) return;
    const messages = [...current.messages];
    messages[index] = replaceEqualDeep(current.messages[index], message);
    if (messages[index] !== current.messages[index]) this.#publish(page.agentId, { ...current, messages });
  }

  /**
   * Shows a page around a searched message. A page that meets the loaded window adds its older
   * messages to it. Another page replaces the window until the latest messages load again.
   */
  applyAround(page: ConversationPage) {
    // A reader who left the chat does not need it, and the next one opens at the latest message.
    if (!this.isObserved(page.agentId)) return;
    this.flush();
    const current = this.#loaded(page.agentId);
    const indices =
      current && !current.detached && current.threadId === page.threadId ? this.#indices.get(page.agentId) : undefined;
    const overlap = indices ? page.messages.findIndex((message) => indices.has(message.id)) : -1;
    if (current && overlap >= 0) {
      // The window already starts at the page or before it.
      if (overlap === 0) return;
      this.#publish(page.agentId, {
        ...current,
        messages: [...page.messages.slice(0, overlap), ...current.messages],
        references: { ...current.references, ...page.references },
        pageInfo: page.pageInfo,
        olderError: false,
      });
      return;
    }
    this.#latestPages.delete(page.agentId);
    this.#upToDate.delete(page.agentId);
    this.#publish(page.agentId, { ...page, olderLoading: false, olderError: false, detached: true });
  }

  loadLatest(
    agentId: string,
    read: ReadPage,
    isCurrent: () => boolean,
    refresh = false,
    attach = false,
  ): Promise<ConversationPage> {
    const pending = this.#loads.get(agentId);
    if (pending) {
      if (refresh) pending.dirty = true;
      if (attach) pending.attach = true;
      return pending.promise;
    }
    const load: { promise: Promise<ConversationPage>; dirty: boolean; discard: boolean; attach: boolean } = {
      dirty: false,
      discard: false,
      attach,
      promise: Promise.resolve()
        .then(async () => {
          let page: ConversationPage;
          do {
            load.dirty = false;
            load.discard = false;
            page = await read();
            if (page.agentId !== agentId) throw new Error("The server returned a page for another conversation.");
            if (!isCurrent() || this.#loads.get(agentId) !== load) return page;
            if (load.discard) load.dirty = true;
            else this.applyPage(page, undefined, load.attach);
          } while (load.dirty);
          this.#upToDate.add(agentId);
          return page;
        })
        .finally(() => {
          if (this.#loads.get(agentId) === load) {
            this.#loads.delete(agentId);
            this.#liveDeltas.delete(agentId);
            // The full page did not come, so the chat has no messages that it can keep up to date.
            if (this.get(agentId)?.preview) this.remove(agentId);
            // The held deltas apply after the page, also when the page is older than the window and changes nothing.
            if (this.#deltas.has(agentId)) this.flush();
            // The page can be unchanged, so publish does not run, and the chat still leaves "updating".
            this.#notify(agentId);
          }
        }),
    };
    this.#loads.set(agentId, load);
    this.#notify(agentId);
    return load.promise;
  }

  async loadOlder(agentId: string, read: ReadPage, isCurrent: () => boolean) {
    const current = this.#loaded(agentId);
    const cursor = current?.pageInfo.olderCursor;
    if (!current || current.olderLoading || !current.pageInfo.hasOlder || !cursor) return;
    const token = Symbol();
    this.#olderLoads.set(agentId, token);
    const valid = () => isCurrent() && this.#olderLoads.get(agentId) === token;
    this.#publish(agentId, { ...current, olderLoading: true, olderError: false }, false);
    try {
      const page = await read(cursor);
      if (page.agentId !== agentId) throw new Error("The server returned a page for another conversation.");
      if (valid()) this.applyPage(page, cursor);
    } catch {
      const latest = this.get(agentId);
      if (valid() && latest?.pageInfo.olderCursor === cursor)
        this.#publish(agentId, { ...latest, olderError: true }, false);
    } finally {
      const latest = this.get(agentId);
      if (this.#olderLoads.get(agentId) === token) {
        this.#olderLoads.delete(agentId);
        if (latest) this.#publish(agentId, { ...latest, olderLoading: false }, false);
      }
    }
  }

  enqueue(delta: Delta) {
    if (!this.get(delta.agentId)) return;
    // A closed chat that missed changes reads its latest page when it opens. A delta would add the end
    // of a message to its old window, and the phone's copy would keep that part message.
    if (!this.isObserved(delta.agentId) && !this.#upToDate.has(delta.agentId) && !this.#loads.has(delta.agentId))
      return;
    const pending = this.#deltas.get(delta.agentId) ?? [];
    pending.push(delta);
    this.#deltas.set(delta.agentId, pending);
    this.#cancelFrame ??= this.schedule(() => this.flush());
  }

  flush() {
    this.#cancelFrame?.();
    this.#cancelFrame = null;
    const pending = this.#deltas;
    this.#deltas = new Map();
    for (const [agentId, waiting] of pending) {
      const current = this.get(agentId);
      const indices = this.#indices.get(agentId);
      let deltas = waiting;
      // During a latest-page read, text of a loaded message shows at once. Text of a new message waits
      // for the page, which gives the message its itemType (such as commentary), and the text after it
      // waits too, so the order stays.
      if (this.#loads.has(agentId)) {
        const ready = this.isUpToDate(agentId)
          ? deltas.findIndex((event) => !indices?.has(event.messageId) || event.threadId !== current?.threadId)
          : 0;
        const held = ready < 0 ? [] : deltas.slice(ready);
        if (held.length) this.#deltas.set(agentId, [...held, ...(this.#deltas.get(agentId) ?? [])]);
        deltas = ready < 0 ? deltas : deltas.slice(0, ready);
        if (!deltas.length || !current) continue;
        const live = this.#liveDeltas.get(agentId) ?? { base: current.revision, applied: [] };
        live.applied.push(...deltas);
        this.#liveDeltas.set(agentId, live);
      }
      if (!current || current.preview || !indices) continue;
      let revision = current.revision;
      let threadId = current.threadId;
      let activeTurnId = current.activeTurnId;
      const updates = new Map<string, { event: Delta; parts: string[] }>();
      for (const event of deltas) {
        if (event.revision <= revision || (threadId !== null && event.threadId !== threadId)) continue;
        threadId = event.threadId;
        const update = updates.get(event.messageId);
        if (update) update.parts.push(event.delta);
        else updates.set(event.messageId, { event, parts: [event.delta] });
        revision = event.revision;
        activeTurnId = event.turnId;
      }
      if (!updates.size) continue;
      const messages = [...current.messages];
      let added = false;
      for (const [messageId, { event, parts }] of updates) {
        const text = parts.join("");
        const index = indices.get(messageId);
        if (index === undefined) {
          // A window around a searched message does not reach the newest messages.
          if (current.detached) continue;
          added = true;
          messages.push(deltaMessage(event, text));
        } else {
          const message = messages[index];
          if (!message) throw new Error("The streamed message is missing.");
          const itemType = message.itemType ?? event.itemType;
          messages[index] = {
            ...message,
            text: message.text + text,
            status: "streaming",
            ...(itemType ? { itemType } : {}),
          };
        }
      }
      if (added) {
        this.#publish(agentId, { ...current, messages, revision, activeTurnId, threadId });
      } else {
        this.#publish(agentId, { ...current, messages, revision, activeTurnId, threadId }, false);
      }
    }
  }
}
