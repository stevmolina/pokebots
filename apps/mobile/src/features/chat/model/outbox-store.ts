import { MOBILE_ATTACHMENT_BYTES } from "@pokebots/team-client/remote-peer";
import { errorReference } from "@pokebots/user-errors/reference";
import type { BusySendAction } from "@/features/workspace/model/workspace-types";
import type { ChatAttachment } from "../components/use-chat-attachments";
import {
  type DecodedOutbox,
  type OutboxFile,
  type OutboxMessage,
  type OutboxTarget,
  outboxRetrySafe,
  outboxTargetKey,
  type PersistedOutbox,
} from "./outbox";
import { ChatUploadCancelledError } from "./upload-chat-attachments";

/** The phone's copy of the outbox. Every method can fail with an I/O error. */
export interface OutboxStorage {
  /** The saved outbox, or null when there is none. Throws when the file exists but cannot be read. */
  load: () => Promise<DecodedOutbox | null>;
  save: (outbox: PersistedOutbox) => Promise<void>;
  /** Keeps a copy of a saved outbox that this version could not read fully, before it is replaced. */
  keepUnreadable: () => Promise<void>;
  writeFiles: (clientMessageId: string, files: readonly ChatAttachment[]) => Promise<OutboxFile[]>;
  readFile: (clientMessageId: string, file: OutboxFile) => Promise<string>;
  /** The file's address on this phone, for an image preview. */
  fileUri: (clientMessageId: string, file: OutboxFile) => string;
  removeFiles: (clientMessageId: string) => Promise<void>;
}

export interface OutboxDelivery {
  /** The files with their bytes, in order. */
  files: ChatAttachment[];
  cancelled: () => boolean;
  progress: (completed: number) => void;
  fileProgress: (fraction: number) => void;
  /**
   * Call right before the request that can store the message. `repeatSafe` says whether the host
   * answers a repeat with the first receipt. Rejects when the message may be stored and a repeat is
   * not safe.
   */
  beforeStore: (repeatSafe: boolean) => Promise<void>;
}

/** A channel message has no message ID: the channel history shows it once the host stored it. */
export type OutboxDeliveryResult = { messageId: string | null };

type OutboxDeliverer = (message: OutboxMessage, delivery: OutboxDelivery) => Promise<OutboxDeliveryResult>;

export interface OutboxUpload {
  completed: number;
  /** The sent fraction of file number `completed`, from 0 to 1. */
  current: number;
  cancelling: boolean;
}

export interface OutboxSnapshot {
  messages: readonly OutboxMessage[];
  uploads: ReadonlyMap<string, OutboxUpload>;
  /** Messages whose request that can store them is in flight. Their host row can arrive before the receipt. */
  storing: ReadonlySet<string>;
  online: ReadonlySet<string>;
  /** Messages whose text and files are in a composer after Edit. The chat does not draw them. */
  editing: ReadonlySet<string>;
  /** The phone could not save or read the outbox. Unsaved messages send only while the app runs. */
  storageFailed: boolean;
}

/** What Edit gives back to the composer. */
export interface OutboxDraft {
  createArtifact?: boolean;
  text: string;
  replyToMessageId: string | null;
  files: ChatAttachment[];
}

class OutboxRepeatUnsafeError extends Error {
  constructor() {
    super("The host may have stored this message, and a repeat could store it again.");
  }
}

interface OutboxStoreOptions {
  storage: OutboxStorage | null;
  deliver: OutboxDeliverer;
  /** The text of a failed attempt, in the reader's language. */
  describeError: (error: unknown) => string;
  /** Reports a failed attempt. A stopped upload is not a failure. */
  reportFailure?: (error: unknown, message: OutboxMessage) => void;
  now?: () => number;
  randomId: () => string;
}

/**
 * The messages that the person sent and the host has not drawn yet, for every chat of one account.
 * The phone keeps them over a restart. Each chat sends its messages one at a time, in order, while
 * its server is online. A failed message stops the messages behind it until the person retries,
 * edits or cancels it.
 */
export class OutboxStore {
  private messages: OutboxMessage[] = [];
  private snapshotValue: OutboxSnapshot = {
    messages: [],
    uploads: new Map(),
    storing: new Set(),
    online: new Set(),
    editing: new Set(),
    storageFailed: false,
  };
  private readonly listeners = new Set<() => void>();
  /** The bytes of files added in this run. Sent messages use them to fill the preview cache. */
  private readonly memoryFiles = new Map<string, ChatAttachment[]>();
  /**
   * Saves of messages with files. A large file can come from the folder of the message that
   * this one replaces, which goes when the save ends, so the upload waits for the saved copy.
   */
  private readonly saving = new Map<string, Promise<boolean>>();
  private readonly uploads = new Map<string, OutboxUpload>();
  /** Replaced on each change only, so a progress update does not draw the chat's rows again. */
  private storing: ReadonlySet<string> = new Set();
  private readonly cancelRequests = new Set<string>();
  /** Messages that Edit reads back. They neither start nor leave the outbox until it is done. */
  private readonly holds = new Set<string>();
  /** Messages that a composer has after Edit. They stay saved and stopped, and nothing sends them. */
  private editing: ReadonlySet<string> = new Set();
  // A route can still submit its local id after the receipt leaves the visible queue.
  private readonly startedTasks = new Map<string, string>();
  private readonly connections = new Map<string, number>();
  // A dropped request can arrive before the connection list changes. Wait for that server's next connection.
  private readonly disconnected = new Map<string, number>();
  private online: ReadonlySet<string> = new Set();
  private storageFailed = false;
  /** Saves wait for the load: a save before it would replace messages that the phone kept. */
  private loaded = false;
  private loading: Promise<void> | null = null;
  /** No save after a load that failed: the file may still hold messages this run could not read. */
  private canSave = true;
  private dirty = false;
  /** Set and cleared in the same task as the loop's last check, so no change waits for a loop that ended. */
  private looping = false;
  private writing: Promise<boolean> = Promise.resolve(true);
  private readonly now: () => number;

  constructor(private readonly options: OutboxStoreOptions) {
    this.now = options.now ?? Date.now;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  snapshot = (): OutboxSnapshot => this.snapshotValue;

  /** The bytes of a message's files added in this run, for the preview cache. */
  filesInMemory(clientMessageId: string): readonly ChatAttachment[] {
    return this.memoryFiles.get(clientMessageId) ?? [];
  }

  /** Where a pending row reads an image: the chosen file, its bytes, or the outbox copy. */
  previewUri(message: OutboxMessage, file: OutboxFile): string | null {
    const memory = this.memoryFiles.get(message.clientMessageId)?.find((item) => item.id === file.id);
    if (memory) return memory.uri ?? `data:${memory.mimeType};base64,${memory.base64}`;
    return file.fileName && this.options.storage ? this.options.storage.fileUri(message.clientMessageId, file) : null;
  }

  load(): Promise<void> {
    this.loading ??= this.readSaved();
    return this.loading;
  }

  private async readSaved(): Promise<void> {
    const { storage } = this.options;
    if (!storage) {
      this.loaded = true;
      this.pump();
      return;
    }
    let restored: OutboxMessage[] = [];
    try {
      const saved = await storage.load();
      if (saved?.dropped) await storage.keepUnreadable();
      restored = saved?.messages ?? [];
    } catch {
      this.canSave = false;
      this.storageFailed = true;
    }
    const now = this.now();
    const kept: OutboxMessage[] = [];
    for (const message of restored) {
      // The host transcript is the truth for a message with a receipt.
      if (message.state === "sent") {
        void storage.removeFiles(message.clientMessageId).catch(() => undefined);
        continue;
      }
      kept.push(
        message.state === "failed"
          ? { ...message, returned: false }
          : outboxRetrySafe(message, now)
            ? { ...message, state: "waiting", returned: false }
            : { ...message, state: "failed", returned: false, repeatSafe: false },
      );
    }
    // Messages saved before this run are older than the ones added while it loaded.
    this.messages = [...kept, ...this.messages];
    this.loaded = true;
    this.publish();
    if (this.dirty || kept.length !== restored.length) void this.persist();
    this.pump();
  }

  /** Only waiting messages resume. A failed message needs an explicit Retry. */
  setOnline(serverIds: ReadonlySet<string>): void {
    for (const id of serverIds) {
      if (!this.online.has(id)) this.connections.set(id, (this.connections.get(id) ?? 0) + 1);
    }
    this.online = serverIds;
    this.publish();
    this.pump();
  }

  /**
   * Adds a message at the end of its chat, and saves it on the phone at once. `replaces` are the
   * messages that Edit gave to its composer: they go when the save of this one ends, so that an app
   * closed before then still has the original.
   */
  add(
    target: OutboxTarget,
    input: {
      text: string;
      replyToMessageId: string | null;
      files: readonly ChatAttachment[];
      createArtifact?: boolean;
      busy?: BusySendAction;
      /** A fixed id for a message that can be asked for twice, such as a resend after a sign-in. */
      clientMessageId?: string;
    },
    replaces: readonly string[] = [],
  ): OutboxMessage {
    const clientMessageId = input.clientMessageId ?? this.options.randomId();
    const existing = this.find(clientMessageId);
    if (existing) return existing;
    // Composer file ids restart in each chat, and an outbox outlives the chat that wrote it.
    const files = input.files.map((file, index) => ({
      ...file,
      id: `mobile-draft-attachment-${clientMessageId}-${index}`,
    }));
    const message: OutboxMessage = {
      clientMessageId,
      target: this.confirmedTarget(target),
      ...(input.createArtifact ? { createArtifact: true } : {}),
      ...(input.busy ? { busy: input.busy } : {}),
      text: input.text,
      replyToMessageId: input.replyToMessageId,
      files: files.map((file) => ({
        id: file.id,
        name: file.name,
        mimeType: file.mimeType,
        size: file.size,
        fileName: "",
        ...(file.dimensions ? { dimensions: file.dimensions } : {}),
      })),
      createdAt: new Date(this.now()).toISOString(),
      firstAttemptAt: null,
      repeatSafe: false,
      state: "waiting",
      messageId: null,
      error: null,
      returned: false,
      stopped: false,
    };
    this.memoryFiles.set(clientMessageId, files);
    this.messages = [...this.messages, message];
    this.publish();
    const saved = this.save(message, files);
    if (files.length) this.saving.set(clientMessageId, saved);
    void saved.then((stored) => {
      this.saving.delete(clientMessageId);
      if (!stored) return;
      for (const id of replaces) void this.cancel(id);
    });
    this.pump();
    return message;
  }

  private async save(message: OutboxMessage, files: ChatAttachment[]): Promise<boolean> {
    const { storage } = this.options;
    if (!storage) return true;
    try {
      if (files.length) {
        const stored = await storage.writeFiles(message.clientMessageId, files);
        if (!this.messages.some((item) => item.clientMessageId === message.clientMessageId)) {
          await storage.removeFiles(message.clientMessageId);
          return false;
        }
        this.update(message.clientMessageId, { files: stored });
        // A large file is sent from the saved copy: the file that it came from can go.
        if (files.some((file) => file.file))
          this.memoryFiles.set(
            message.clientMessageId,
            files.map((file, index) => {
              const saved = stored[index];
              if (!file.file || !saved) return file;
              const uri = storage.fileUri(message.clientMessageId, saved);
              return { ...file, uri, file: { ref: uri, size: file.file.size } };
            }),
          );
      }
      return await this.persist();
    } catch {
      // A message cancelled during the write has no files to keep.
      if (!this.messages.some((item) => item.clientMessageId === message.clientMessageId)) {
        await storage.removeFiles(message.clientMessageId).catch(() => undefined);
        return false;
      }
      this.storageFailed = true;
      this.publish();
      return false;
    }
  }

  /** Sends a failed message again, if a repeat cannot store it twice. */
  retry(clientMessageId: string, runOn?: string): void {
    const message = this.find(clientMessageId);
    if (message?.state !== "failed") return;
    if (!outboxRetrySafe(message, this.now())) {
      this.update(clientMessageId, { repeatSafe: false });
    } else {
      const target =
        message.target.kind === "task" && message.target.taskId === null && runOn !== undefined
          ? { ...message.target, runOn }
          : message.target;
      const files = this.memoryFiles.get(clientMessageId);
      if (files && hasUnsavedFiles(message) && !this.saving.has(clientMessageId)) {
        const saved = this.save(message, files);
        this.saving.set(clientMessageId, saved);
        void saved.then(() => this.saving.delete(clientMessageId));
      }
      this.update(clientMessageId, { target, state: "waiting", error: null, returned: false, stopped: false });
    }
    void this.persist();
    this.pump();
  }

  /** Removes a message that is not sending, and lets the messages behind it go. */
  async cancel(clientMessageId: string): Promise<void> {
    if (!this.take(clientMessageId)) return;
    await this.forget(clientMessageId);
  }

  /**
   * Gives the text, reply and files of a message that is not sending to the composer. The message
   * stays saved, stopped, until the composer sends the change (`cancel`) or the chat closes
   * (`stopEditing`): the chat does not keep a draft that holds an edit.
   */
  async edit(clientMessageId: string): Promise<OutboxDraft | null> {
    const message = this.find(clientMessageId);
    if (!message || !removable(message) || this.holds.has(clientMessageId) || this.editing.has(clientMessageId))
      return null;
    // Read the files first: when the read fails, the message stays where it is.
    this.holds.add(clientMessageId);
    let files: ChatAttachment[];
    try {
      files = await this.readFiles(message);
    } catch (error) {
      this.holds.delete(clientMessageId);
      this.pump();
      throw error;
    }
    // Stop it before anything can start it: the messages behind it go after this.
    this.holds.delete(clientMessageId);
    const current = this.find(clientMessageId);
    if (!current || !removable(current)) return null;
    this.editing = new Set([...this.editing, clientMessageId]);
    this.update(clientMessageId, { state: "failed", error: null, returned: false, stopped: true });
    await this.persist();
    this.pump();
    return {
      text: message.text,
      replyToMessageId: message.replyToMessageId,
      files,
      ...(message.createArtifact ? { createArtifact: true } : {}),
    };
  }

  /** Shows again the messages of an edit that was not sent. They wait, stopped, for the person. */
  stopEditing(clientMessageIds: Iterable<string>): void {
    const ids = new Set(clientMessageIds);
    if (![...ids].some((id) => this.editing.has(id))) return;
    this.editing = new Set([...this.editing].filter((id) => !ids.has(id)));
    this.publish();
  }

  /** Stops the upload of a sending message. The chat then puts it back in the composer. */
  cancelUpload(clientMessageId: string): void {
    const upload = this.uploads.get(clientMessageId);
    if (!upload) return;
    this.cancelRequests.add(clientMessageId);
    this.uploads.set(clientMessageId, { ...upload, cancelling: true });
    this.publish();
  }

  /** Drops sent messages whose host row the chat draws now. */
  settle(clientMessageIds: readonly string[]): void {
    const settled = this.messages.filter(
      (message) => message.state === "sent" && clientMessageIds.includes(message.clientMessageId),
    );
    if (!settled.length) return;
    this.messages = this.messages.filter((message) => !settled.includes(message));
    this.publish();
    for (const message of settled) void this.forget(message.clientMessageId);
  }

  private take(clientMessageId: string): OutboxMessage | null {
    const message = this.find(clientMessageId);
    if (!message || !removable(message)) return null;
    this.messages = this.messages.filter((item) => item !== message);
    if (this.editing.has(clientMessageId))
      this.editing = new Set([...this.editing].filter((id) => id !== clientMessageId));
    this.publish();
    this.pump();
    return message;
  }

  private async forget(clientMessageId: string): Promise<void> {
    this.disconnected.delete(clientMessageId);
    this.memoryFiles.delete(clientMessageId);
    await this.persist();
    await this.options.storage?.removeFiles(clientMessageId).catch(() => undefined);
  }

  private find(clientMessageId: string): OutboxMessage | undefined {
    return this.messages.find((message) => message.clientMessageId === clientMessageId);
  }

  private update(clientMessageId: string, patch: Partial<OutboxMessage>): OutboxMessage | undefined {
    let updated: OutboxMessage | undefined;
    this.messages = this.messages.map((message) => {
      if (message.clientMessageId !== clientMessageId) return message;
      updated = { ...message, ...patch };
      return updated;
    });
    this.publish();
    return updated;
  }

  private async readFiles(message: OutboxMessage): Promise<ChatAttachment[]> {
    await this.saving.get(message.clientMessageId);
    const memory = this.memoryFiles.get(message.clientMessageId);
    if (memory) return memory;
    const { storage } = this.options;
    if (!storage) return [];
    return Promise.all(
      message.files.map(async (file) => {
        const item = {
          id: file.id,
          name: file.name,
          mimeType: file.mimeType,
          size: file.size,
          ...(file.dimensions ? { dimensions: file.dimensions } : {}),
        };
        // A large file is sent from its saved copy in parts, not read into memory.
        if (file.size <= MOBILE_ATTACHMENT_BYTES)
          return { ...item, base64: await storage.readFile(message.clientMessageId, file) };
        const uri = storage.fileUri(message.clientMessageId, file);
        return { ...item, base64: "", uri, file: { ref: uri, size: file.size } };
      }),
    );
  }

  /** Writes the outbox after every change. Writes run one at a time; the last one has the latest list. */
  private persist(): Promise<boolean> {
    this.dirty = true;
    if (!this.options.storage) return Promise.resolve(true);
    if (!this.loaded || !this.canSave) return Promise.resolve(false);
    if (!this.looping) {
      this.looping = true;
      this.writing = this.writeLoop();
    }
    return this.writing;
  }

  private async writeLoop(): Promise<boolean> {
    const { storage } = this.options;
    try {
      while (this.dirty && storage && this.canSave) {
        this.dirty = false;
        // A file write that has not finished has no name yet. Its message is saved when it has one.
        await storage.save({ version: 1, messages: this.messages.filter((message) => !hasUnsavedFiles(message)) });
      }
      return true;
    } catch {
      this.storageFailed = true;
      this.publish();
      return false;
    } finally {
      this.looping = false;
    }
  }

  /** Starts the oldest waiting message of each chat whose server is online, unless one sends. */
  private pump(): void {
    if (!this.loaded) return;
    const blocked = new Set<string>();
    for (const message of this.messages) {
      const key = outboxTargetKey(message.target);
      if (blocked.has(key) || message.state === "sent" || this.editing.has(message.clientMessageId)) continue;
      blocked.add(key);
      // A start changes the list. Read the message as it is now.
      const current = this.find(message.clientMessageId);
      if (
        current?.state === "waiting" &&
        !this.holds.has(current.clientMessageId) &&
        this.online.has(current.target.serverId) &&
        this.disconnected.get(current.clientMessageId) !== this.connections.get(current.target.serverId)
      )
        void this.start(current);
    }
  }

  private async start(queued: OutboxMessage): Promise<void> {
    const { clientMessageId } = queued;
    if (!outboxRetrySafe(queued, this.now())) {
      this.update(clientMessageId, { state: "failed", repeatSafe: false, error: null });
      void this.persist();
      return;
    }
    this.disconnected.delete(clientMessageId);
    const connection = this.connections.get(queued.target.serverId);
    const sending = this.update(clientMessageId, { state: "sending", error: null });
    if (!sending) return;
    this.cancelRequests.delete(clientMessageId);
    if (sending.files.length) this.setUpload(clientMessageId, { completed: 0, current: 0, cancelling: false });
    let result: OutboxDeliveryResult;
    try {
      const files = await this.readFiles(sending);
      const ready = this.find(clientMessageId);
      if (this.options.storage && ready && hasUnsavedFiles(ready)) {
        throw new Error("The outbox did not save the attachments.");
      }
      result = await this.options.deliver(sending, {
        files,
        cancelled: () => this.cancelRequests.has(clientMessageId),
        progress: (completed) => this.patchUpload(clientMessageId, { completed, current: 0 }),
        fileProgress: (current) => this.patchUpload(clientMessageId, { current }),
        beforeStore: async (repeatSafe) => {
          const current = this.find(clientMessageId);
          if (!current) throw new ChatUploadCancelledError();
          if (current.firstAttemptAt !== null && !repeatSafe) throw new OutboxRepeatUnsafeError();
          if (current.firstAttemptAt === null) {
            this.update(clientMessageId, { firstAttemptAt: new Date(this.now()).toISOString(), repeatSafe });
            // A restart after this point knows that the host may have the message.
            if (!(await this.persist())) {
              // No request left the phone. The stored queue can still say waiting.
              this.update(clientMessageId, { firstAttemptAt: null, repeatSafe: false });
              throw new Error("The outbox did not save the delivery attempt.");
            }
          }
          this.storing = new Set([...this.storing, clientMessageId]);
          this.publish();
        },
      });
    } catch (error) {
      this.finishUpload(clientMessageId);
      this.fail(clientMessageId, error, connection);
      return;
    }
    this.finishUpload(clientMessageId);
    if (result.messageId !== null) {
      const current = this.find(clientMessageId);
      // The host's id arrives with the receipt. Later messages of this session send to that id,
      // and a lost receipt never reaches here, so nothing is sent again on a guess.
      if (current) this.adoptServerTask(current, result.messageId);
      this.update(clientMessageId, { state: "sent", messageId: result.messageId });
    } else {
      // A channel send waited for the history of an open channel: the chat already draws the host's row.
      this.messages = this.messages.filter((message) => message.clientMessageId !== clientMessageId);
      this.publish();
      void this.forget(clientMessageId);
    }
    void this.persist();
    this.pump();
  }

  /**
   * Points the rest of a local session at the host's task. The message that just got the receipt
   * keeps its local id until the screen drops it. A failure does not call this: a repeat could start
   * a second task.
   */
  private adoptServerTask(sent: OutboxMessage, serverTaskId: string): void {
    if (sent.target.kind !== "task" || sent.target.taskId !== null || !sent.target.localId) return;
    this.startedTasks.set(outboxTargetKey(sent.target), serverTaskId);
    this.messages = this.messages.map((message) => {
      if (message.clientMessageId === sent.clientMessageId || message.state === "sent") return message;
      const target = this.confirmedTarget(message.target);
      return target === message.target ? message : { ...message, target };
    });
  }

  private confirmedTarget(target: OutboxTarget): OutboxTarget {
    if (target.kind !== "task" || target.taskId !== null || !target.localId) return target;
    const taskId = this.startedTasks.get(outboxTargetKey(target));
    if (!taskId) return target;
    const { agentId, serverId, reopen, expectedTurnId } = target;
    return { kind: "task", serverId, agentId, taskId, reopen, expectedTurnId };
  }

  private fail(clientMessageId: string, error: unknown, connection: number | undefined): void {
    const message = this.find(clientMessageId);
    if (!message) return;
    const reference = errorReference(error);
    if (error instanceof ChatUploadCancelledError || this.cancelRequests.has(clientMessageId)) {
      this.cancelRequests.delete(clientMessageId);
      this.update(clientMessageId, { state: "failed", error: null, returned: true });
    } else if (
      message.target.kind === "task" &&
      message.target.taskId === null &&
      (reference === "http/409/auto_unavailable" || reference === "host/409/auto_unavailable")
    ) {
      // The host refused Auto before creating a thread. Retry can use a different placement.
      this.update(clientMessageId, {
        state: "failed",
        firstAttemptAt: null,
        repeatSafe: false,
        error: this.options.describeError(error),
      });
    } else if (error instanceof OutboxRepeatUnsafeError || !outboxRetrySafe(message, this.now())) {
      this.update(clientMessageId, { state: "failed", repeatSafe: false, error: null });
    } else if (
      connection !== undefined &&
      (reference === "http/503/remote_disconnected" ||
        (message.firstAttemptAt === null &&
          (reference === "timeout/upload" || reference === "timeout/upload/backpressure")))
    ) {
      // If a new connection already arrived, pump can resume right away with the same id.
      this.disconnected.set(clientMessageId, connection);
      this.update(clientMessageId, { state: "waiting", error: null });
    } else {
      this.options.reportFailure?.(error, message);
      this.update(clientMessageId, { state: "failed", error: this.options.describeError(error) });
    }
    void this.persist();
    this.pump();
  }

  private setUpload(clientMessageId: string, upload: OutboxUpload): void {
    this.uploads.set(clientMessageId, upload);
    this.publish();
  }

  private patchUpload(clientMessageId: string, patch: Partial<OutboxUpload>): void {
    const upload = this.uploads.get(clientMessageId);
    if (upload) this.setUpload(clientMessageId, { ...upload, ...patch });
  }

  private finishUpload(clientMessageId: string): void {
    const uploading = this.uploads.delete(clientMessageId);
    const storing = this.storing.has(clientMessageId);
    if (storing) this.storing = new Set([...this.storing].filter((id) => id !== clientMessageId));
    if (storing || uploading) this.publish();
  }

  private publish(): void {
    this.snapshotValue = {
      messages: this.messages,
      uploads: new Map(this.uploads),
      storing: this.storing,
      online: this.online,
      editing: this.editing,
      storageFailed: this.storageFailed,
    };
    for (const listener of this.listeners) listener();
  }
}

function removable(message: OutboxMessage): boolean {
  return message.state === "waiting" || message.state === "failed";
}

function hasUnsavedFiles(message: OutboxMessage): boolean {
  return message.files.some((file) => !file.fileName);
}
