import {
  attachmentReferenceIds,
  expandAttachmentReferences,
  removeAttachmentReferences,
  rewriteAttachmentReferences,
  serializeAttachmentReference,
} from "@pokebots/contracts/attachment-references";
import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import { type AgentTask, type DraftAttachment, LOCAL_SERVER_ID } from "@pokebots/contracts/ipc";
import { AGENT_THREAD_RUNTIME_CAPABILITY } from "@pokebots/contracts/team-protocol/agent-thread-runtime-v1";
import { TEAM_MESSAGE_CLIENT_ID_CAPABILITY } from "@pokebots/contracts/team-protocol/current";
import type { ComposerPasteResult, ComposerSelection } from "@pokebots/ui/features/conversation/ComposerEditor";
import { DRAFT_THREAD_ID } from "@pokebots/ui/features/conversation/threads/thread-types";
import { currentText } from "@pokebots/ui/text";
import { createSignal } from "solid-js";
import { playActionSound } from "../../../action-sounds";
import { actionToast } from "../../../action-toast";
import { isConnectionLoss } from "../../../connection-loss";
import { confirmPlacementSendTarget } from "../../agent-tasks/placement-send-guard";
import type { PastedComposerCopy } from "../composer-clipboard";
import { EMPTY_DRAFT, insertAtSelection, insertPastedText } from "../composer-draft";
import { OUTGOING_THREAD_PREFIX, threadDraftKey } from "../conversation-keys";
import { conversationRuntime } from "../conversation-runtime";
import type {
  ComposerDraft,
  ConversationProps,
  ConversationTarget,
  ConversationThreads,
  ThreadSendResult,
  ThreadStarts,
} from "../conversation-types";
import { importPastedFiles, type PastePreview, pastePreviewTracker } from "./composer-actions";
import { currentConversationTarget } from "./composer-store";
import type { DeliverPendingSend, PendingSendStore } from "./pending-send-store";

// Each member reads the interface language when it is called.
const { t, errorMessage } = currentText();

type Drafts = Record<string, ComposerDraft>;

export interface ThreadComposerProps {
  agent?: Pick<NonNullable<ConversationProps["agent"]>, "id" | "busyMessageMode"> | undefined;
  channel?: Pick<NonNullable<ConversationProps["channel"]>, "id" | "threads" | "attachmentsHidden"> | undefined;
  server?: Pick<NonNullable<ConversationProps["server"]>, "id" | "kind" | "compatibility"> | undefined;
  defaultBusyMessageMode?: ConversationProps["defaultBusyMessageMode"];
  threads?:
    | Pick<ConversationThreads, "open" | "viewId" | "starting" | "starts" | "acceptsFiles" | "acceptsReplies">
    | undefined;
  runtime?: ConversationProps["runtime"];
}

export interface ThreadComposerActionsDeps {
  props: ThreadComposerProps;
  /** Optional override for discarding draft attachments (defaults to conversationRuntime). */
  discardAttachment?: ((id: string, serverId: string) => Promise<void>) | undefined;
  threadDrafts: () => Drafts;
  setThreadDrafts: (update: (current: Drafts) => Drafts) => void;
  pastePreviews: () => readonly PastePreview[];
  setPastePreviews: (update: (current: readonly PastePreview[]) => readonly PastePreview[]) => void;
  /** A pending Save of a queue edit owns the draft, so the draft does not change. */
  draftLocked?: ((key: string) => boolean) | undefined;
  /** A file that a queue edit still needs, such as one of the queued message. It is not deleted. */
  keepsAttachment?: ((id: string) => boolean) | undefined;
  /** Shared optimistic pending-send store, keyed by `threadDraftKey`. */
  pendingSends?: PendingSendStore | undefined;
  /** Focuses the open thread composer, such as after Edit restores a failed send. */
  requestFocus?: (() => void) | undefined;
}

/**
 * The message box of a side thread. Each file is a reference in the text, where it was added. An image
 * also shows in the thumbnail row, as in the agent's own chat, and stays there when its reference goes. A thread takes files on this computer, or on a host with
 * `agent-thread-files-v1`: `agent-tasks-v1` carries text only.
 */
export function createThreadComposerActions(deps: ThreadComposerActionsDeps) {
  /** The thread of a room takes the files that the room takes, and always a reply. */
  const acceptsFiles = () =>
    deps.props.channel?.threads ? !deps.props.channel.attachmentsHidden?.() : deps.props.threads?.acceptsFiles === true;
  const acceptsReplies = () => deps.props.channel?.threads !== undefined || deps.props.threads?.acceptsReplies === true;
  /** The thread draft that each import in progress goes to, by request id. A send waits for them. */
  const imports = new Map<string, { key: string; ended: Promise<void>; end: () => void }>();
  /** Changes when an import starts or ends, so that a view that reads `importing` draws again. */
  const [importsVersion, setImportsVersion] = createSignal(0);

  function trackImport(requestId: string, key: string): void {
    let end = () => {};
    const ended = new Promise<void>((resolve) => {
      end = resolve;
    });
    imports.set(requestId, { key, ended, end });
    setImportsVersion((version) => version + 1);
  }

  /** Ends an import, and returns the key of its draft. */
  function releaseImport(requestId: string): string | undefined {
    const entry = imports.get(requestId);
    imports.delete(requestId);
    entry?.end();
    if (entry) setImportsVersion((version) => version + 1);
    return entry?.key;
  }

  /** True while a file import to this draft runs, so that the message box can offer Cancel. */
  function importing(key: string | undefined): boolean {
    importsVersion();
    return key !== undefined && [...imports.values()].some((entry) => entry.key === key);
  }

  /** Waits until each import to this draft ended, also an import that starts during the wait. */
  async function importsEnded(key: string | undefined): Promise<void> {
    for (;;) {
      const pending = [...imports.values()].filter((entry) => entry.key === key).map((entry) => entry.ended);
      if (!pending.length) return;
      await Promise.all(pending);
    }
  }

  /**
   * The draft that took the place of another one: a thread that started has the draft of its task. An
   * import or a dictation that began before writes to the draft that is on screen now.
   */
  const movedDrafts = new Map<string, string>();
  const currentKey = (key: string): string => movedDrafts.get(key) ?? key;
  /** The files that a message on its way to a new thread waits for, by its `clientMessageId`. */
  const outgoingDrafts = new Map<string, string>();
  /** Outgoing drafts whose message the user dismissed. A file that comes later is discarded. */
  const dismissedDrafts = new Set<string>();

  /** The draft of the open side thread, or of the new thread tab. Undefined while the agent's own chat is open. */
  function openDraftKey(): string | undefined {
    const target = currentConversationTarget(deps.props);
    const threads = deps.props.threads;
    return target && threads && threads.open !== undefined
      ? threadDraftKey(target, threads.open?.id ?? threads.starting?.id ?? threads.viewId ?? DRAFT_THREAD_ID)
      : undefined;
  }

  /** Moves a draft, with the files that still import into it. What `to` holds stays after it. */
  function moveDraft(from: string, to: string): void {
    deps.setThreadDrafts((current) => {
      const { [from]: moved, ...rest } = current;
      if (!moved) return current;
      const held = rest[to] ?? EMPTY_DRAFT;
      return {
        ...rest,
        [to]: {
          ...held,
          ...(held.createArtifact || moved.createArtifact ? { createArtifact: true } : {}),
          text: [moved.text, held.text].filter((text) => text.trim()).join("\n\n"),
          attachments: [...moved.attachments, ...held.attachments],
          replyToMessageId: held.replyToMessageId ?? moved.replyToMessageId,
        },
      };
    });
    let importing = false;
    for (const entry of imports.values())
      if (entry.key === from) {
        entry.key = to;
        importing = true;
      }
    if (!importing) return;
    setImportsVersion((version) => version + 1);
    deps.setPastePreviews((current) =>
      current.map((preview) => (preview.draftKey === from ? { ...preview, draftKey: to } : preview)),
    );
  }

  /** The draft of a side thread in the side panel. */
  function sideDraftKey(id: string): string | undefined {
    const target = currentConversationTarget(deps.props);
    return target ? threadDraftKey(target, id) : undefined;
  }

  function draft(key: string): ComposerDraft {
    return deps.threadDrafts()[currentKey(key)] ?? EMPTY_DRAFT;
  }

  /** An empty draft leaves the list, so the stored drafts keep only the boxes with content. */
  function updateDraft(target: string, update: (draft: ComposerDraft) => ComposerDraft): void {
    const key = currentKey(target);
    if (deps.draftLocked?.(key)) return;
    deps.setThreadDrafts((current) => {
      const next = update(current[key] ?? EMPTY_DRAFT);
      if (next.createArtifact || next.text || next.attachments.length > 0 || next.replyToMessageId)
        return { ...current, [key]: next };
      if (!(key in current)) return current;
      const { [key]: _removed, ...rest } = current;
      return rest;
    });
  }

  function discard(attachments: readonly DraftAttachment[], serverId: string): void {
    const drop =
      deps.discardAttachment ??
      ((id: string, server: string) => conversationRuntime(deps.props).agent.discardDraftAttachment(id, server));
    for (const attachment of attachments)
      if (!deps.keepsAttachment?.(attachment.id)) void drop(attachment.id, serverId);
  }

  // Each file of a drop is its own import, and all of them start in one task: one toast is enough.
  let refusedInTask = false;
  function refuseFiles(): void {
    if (refusedInTask) return;
    refusedInTask = true;
    queueMicrotask(() => {
      refusedInTask = false;
    });
    actionToast.error(t("conversation.threads.error.files"));
  }

  /** The images of the draft, in the thumbnail row. A send takes them, also when the text no longer names them. */
  function rowImages(key: string): DraftAttachment[] {
    return draft(key).attachments.filter((attachment) => attachment.kind === "image");
  }

  /** The pasted images that still import into the draft. */
  function pendingImages(key: string | undefined): readonly PastePreview[] {
    return key ? deps.pastePreviews().filter((preview) => preview.draftKey === key) : [];
  }

  function removeAttachment(key: string | undefined, id: string): void {
    const target = currentConversationTarget(deps.props);
    if (!key || !target) return;
    const removed = draft(key).attachments.filter((attachment) => attachment.id === id);
    if (!removed.length) return;
    updateDraft(key, (current) => ({
      ...current,
      text: removeAttachmentReferences(current.text, id),
      attachments: current.attachments.filter((attachment) => attachment.id !== id),
    }));
    discard(removed, target.serverId);
  }

  /**
   * Discards each file other than an image whose reference the user deleted. The row shows only
   * images, so such a file could not be removed, and it would still count toward the limit.
   */
  function dropUnreferenced(key: string, serverId: string): void {
    const referenced = attachmentReferenceIds(draft(key).text);
    const unreferenced = draft(key).attachments.filter(
      (attachment) => attachment.kind !== "image" && !referenced.has(attachment.id),
    );
    if (!unreferenced.length) return;
    const ids = new Set(unreferenced.map((attachment) => attachment.id));
    updateDraft(key, (current) => ({
      ...current,
      attachments: current.attachments.filter((attachment) => !ids.has(attachment.id)),
    }));
    discard(unreferenced, serverId);
  }

  /**
   * Takes an import from a drop or the file picker for the open thread. A thread on another computer
   * refuses it, and the import then has no target. False when no thread takes the files.
   */
  function claimImport(requestId: string, serverId: string): boolean {
    const key = openDraftKey();
    if (!key) return false;
    if (!acceptsFiles()) {
      refuseFiles();
      return false;
    }
    if (currentConversationTarget(deps.props)?.serverId !== serverId) return false;
    trackImport(requestId, key);
    return true;
  }

  /**
   * Adds the files that fit the draft and puts their references at the selection, or at the end when
   * the text changed since `before`. A message that would be too long keeps none of them.
   */
  function addFiles(
    key: string,
    serverId: string,
    imported: readonly DraftAttachment[],
    at?: { before: string; selection: ComposerSelection },
  ): ComposerPasteResult | undefined {
    if (dismissedDrafts.has(key)) {
      discard(imported, serverId);
      return;
    }
    dropUnreferenced(key, serverId);
    const available = Math.max(0, INPUT_LIMITS.attachments - draft(key).attachments.length);
    const accepted = imported.slice(0, available);
    discard(imported.slice(available), serverId);
    if (imported.length > accepted.length)
      actionToast.error(t("composer.error.attachmentLimit", { limit: INPUT_LIMITS.attachments }));
    if (!accepted.length) return;
    const references = accepted
      .map((attachment) => serializeAttachmentReference(attachment.name, attachment.id))
      .join(" ");
    const result = insertAtSelection(draft(key).text, references, at);
    if (result.value.length > INPUT_LIMITS.messageText) {
      discard(accepted, serverId);
      actionToast.error(t("error.agent.messageTooLong"));
      return;
    }
    updateDraft(key, (current) => ({
      ...current,
      text: result.value,
      attachments: [...current.attachments, ...accepted],
    }));
    return result;
  }

  /** Puts a pasted text at the selection, or at the end when the text changed since `at.before`. */
  function insertText(
    key: string,
    text: string,
    at: { before: string; selection: ComposerSelection },
  ): ComposerPasteResult | undefined {
    if (dismissedDrafts.has(key)) return;
    const result = insertPastedText(draft(key).text, text, at);
    if (result) updateDraft(key, (current) => ({ ...current, text: result.value }));
    return result;
  }

  /**
   * Imports pasted files and puts their references at the selection. `text` is the text of a long paste
   * that `files` holds: when no file comes, that text goes at the selection, so the paste loses nothing.
   */
  async function pasteFiles(
    files: ReadonlyArray<File | Promise<File>>,
    selection: ComposerSelection,
    key = openDraftKey(),
    text?: string,
  ): Promise<ComposerPasteResult | undefined> {
    const target = currentConversationTarget(deps.props);
    if (!key || !target) return;
    const requestId = crypto.randomUUID();
    // A send of a new thread takes its files along, so the draft of an import can change.
    const into = () => imports.get(requestId)?.key ?? key;
    const fallback = (before: string) =>
      text === undefined ? undefined : insertText(into(), text, { before, selection });
    if (!acceptsFiles()) {
      // A thread that takes no files still takes a long text.
      if (text !== undefined) return fallback(draft(key).text);
      refuseFiles();
      return;
    }
    dropUnreferenced(key, target.serverId);
    const before = draft(key).text;
    trackImport(requestId, key);
    const previews = pastePreviewTracker(key, deps.setPastePreviews, target.serverId !== LOCAL_SERVER_ID);
    try {
      const imported = await importPastedFiles(
        files,
        () => draft(into()).attachments.length,
        (data) => conversationRuntime(deps.props).agent.importAttachmentData(data, target.serverId),
        previews.onAccepted,
      );
      // The draft refused the files and shows why. The pasted text still comes.
      return addFiles(into(), target.serverId, imported, { before, selection }) ?? fallback(before);
    } catch (error) {
      actionToast.error(errorMessage(error, t("composer.error.keepAttachments")));
      return fallback(before);
    } finally {
      previews.stop();
      releaseImport(requestId);
    }
  }

  function setCreateArtifact(key: string | undefined, createArtifact: boolean): void {
    if (key) updateDraft(key, (current) => ({ ...current, createArtifact }));
  }

  function setText(key: string | undefined, text: string): void {
    if (key) updateDraft(key, (current) => ({ ...current, text }));
  }

  /** The message of the thread that the draft replies to, or null for no reply. */
  function setReply(key: string | undefined, replyToMessageId: string | null): void {
    if (key) updateDraft(key, (current) => ({ ...current, replyToMessageId }));
  }

  /** True while the machine check of a send runs. The draft is still in the box, so another send waits. */
  let placementCheckPending = false;

  /**
   * Sends the draft with the files that it still names and the images of its row, after each import of
   * the draft ended. When the message went, the sent text leaves the draft and each file whose
   * reference the user deleted is discarded. A file that came during the send stays.
   */
  async function send(
    threads: Pick<ConversationThreads, "onSend" | "onDeliver" | "placement" | "starting" | "starts"> & {
      open?: AgentTask | null | undefined;
      task?: AgentTask | undefined;
    },
    typed: string,
    // The first message of a new thread starts the thread and opens it, so the key is read before the send.
    key = openDraftKey(),
    queueOnly?: boolean,
    steer?: boolean,
  ): Promise<boolean> {
    // The machine that runs this thread may have gone offline since the menu last read it. Ask again
    // before anything leaves the draft: Cancel keeps the text, "Send on home" moves home, then sends.
    const guard = threads.placement?.sendGuard;
    if (guard) {
      // The draft stays in the box while the check runs, so a second Enter would send it twice.
      if (placementCheckPending) return false;
      placementCheckPending = true;
      const allowed = await confirmPlacementSendTarget(guard).finally(() => {
        placementCheckPending = false;
      });
      if (!allowed) return false;
    }
    // The files of the draft belong to the server on screen now; a switch during the import does not move them (#9123).
    const target = currentConversationTarget(deps.props);
    // The first message of a thread shows its thread now. The host, and files that still import, come after.
    if (threads.starts && !threads.task && deps.pendingSends && key && target)
      return sendToNewThread(deps.pendingSends, threads.starts, threads.starting?.id, key, target);
    await importsEnded(key);
    // An import that ended put its reference in the draft after the user pressed Send.
    const images = key ? rowImages(key) : [];
    const typedText = key ? draft(key).text.trim() : typed;
    // A thread takes its title from the text, so a message of images only names them.
    const text = typedText || images.map((image) => serializeAttachmentReference(image.name, image.id)).join(" ");
    if (!text) return false;
    const before = key ? draft(key).text : "";
    const attachments = key ? draft(key).attachments : [];
    // A server that lost the reply route takes the message without its reply.
    const replyToMessageId = key && acceptsReplies() ? draft(key).replyToMessageId : null;
    const createArtifact = key ? draft(key).createArtifact : false;
    const referenced = attachmentReferenceIds(text);
    for (const image of images) referenced.add(image.id);
    const keptAttachments = attachments.filter((attachment) => referenced.has(attachment.id));
    const droppedAttachments = attachments.filter((attachment) => !referenced.has(attachment.id));

    const clearSentDraft = () => {
      if (!key) return;
      const known = new Set(attachments.map((attachment) => attachment.id));
      updateDraft(key, (current) => ({
        ...current,
        createArtifact: false,
        // A file that came during the send put its reference after the sent text.
        text: current.text.startsWith(before) ? current.text.slice(before.length).trimStart() : "",
        attachments: current.attachments.filter((attachment) => !known.has(attachment.id)),
        // A reply that the user chose during the send stays for the next message.
        replyToMessageId: current.replyToMessageId === replyToMessageId ? null : current.replyToMessageId,
      }));
      if (target && droppedAttachments.length) discard(droppedAttachments, target.serverId);
    };

    const pendingSends = deps.pendingSends;
    if (pendingSends && key && target) {
      const task = threads.task ?? threads.open ?? null;
      const hostSteers = (deps.props.agent?.busyMessageMode ?? deps.props.defaultBusyMessageMode) === "steer";
      const queued =
        Boolean(task) &&
        (!hostSteers || queueOnly === true) &&
        !steer &&
        (Boolean(task?.activeTurnId) ||
          (task?.queue?.length ?? 0) > 0 ||
          pendingSends.list(key).some((item) => item.state !== "failed"));
      const server = deps.props.server;
      // Only `sendToNewThread` checks that the host starts one thread for a repeated start.
      const retrySafe =
        target.serverId === LOCAL_SERVER_ID ||
        // Each host takes one operation id of a channel message one time.
        deps.props.channel !== undefined ||
        (task !== null &&
          server?.id === target.serverId &&
          (server.kind !== "remote" ||
            Boolean(server.compatibility?.capabilities.includes(TEAM_MESSAGE_CLIENT_ID_CAPABILITY))));
      const sentDraft: ComposerDraft = {
        text: before,
        attachments: keptAttachments,
        replyToMessageId,
        ...(createArtifact !== undefined ? { createArtifact } : {}),
      };
      clearSentDraft();
      pendingSends.add(
        key,
        { draft: sentDraft, text, retrySafe, queued, serverId: target.serverId },
        threadDelivery(threads, key, target, pendingSends, queueOnly, steer),
      );
      return true;
    }

    const sent = await threads.onSend(
      text,
      keptAttachments.map((attachment) => attachment.id),
      replyToMessageId,
      createArtifact,
      queueOnly,
      steer,
    );
    if (!sent || !key) return sent;
    clearSentDraft();
    return sent;
  }

  /** What a send takes from a draft: the text, the files that it names and the images of its row. */
  function draftMessage(key: string): { text: string; sent: ComposerDraft; dropped: DraftAttachment[] } {
    const held = draft(key);
    const images = rowImages(key);
    // A thread takes its title from the text, so a message of images only names them.
    const text =
      held.text.trim() || images.map((image) => serializeAttachmentReference(image.name, image.id)).join(" ");
    const referenced = attachmentReferenceIds(text);
    for (const image of images) referenced.add(image.id);
    return {
      text,
      sent: {
        text: held.text,
        attachments: held.attachments.filter((attachment) => referenced.has(attachment.id)),
        replyToMessageId: null,
      },
      dropped: held.attachments.filter((attachment) => !referenced.has(attachment.id)),
    };
  }

  /**
   * A host that lets a thread run on its own model also starts one thread for a repeated
   * `clientMessageId`: the start got that before the model routes. An older host can start two.
   */
  function startRetrySafe(serverId: string): boolean {
    const server = deps.props.server;
    if (serverId === LOCAL_SERVER_ID) return true;
    if (server?.id !== serverId) return false;
    if (server.kind !== "remote") return true;
    const capabilities = server.compatibility?.capabilities;
    return Boolean(
      capabilities?.includes(TEAM_MESSAGE_CLIENT_ID_CAPABILITY) &&
        capabilities.includes(AGENT_THREAD_RUNTIME_CAPABILITY),
    );
  }

  /**
   * Sends the first message of a new thread, or a message behind it, with no wait before the thread
   * shows. The thread, its row and its empty message box come in one step. The message goes out when its
   * files imported. When the host answers, the messages and what the user typed meanwhile move to the
   * task, also in one step.
   */
  function sendToNewThread(
    pendingSends: PendingSendStore,
    starts: ThreadStarts,
    startingId: string | undefined,
    key: string,
    target: ConversationTarget,
  ): boolean {
    const importsFiles = [...imports.values()].some((entry) => entry.key === key);
    const { text, sent, dropped } = draftMessage(key);
    if (!text && !importsFiles) return false;
    const clientMessageId = crypto.randomUUID();
    const startId = startingId ?? starts.begin(text, clientMessageId);
    // The thread can have its task already, when the host answered during this send.
    const startKey = threadDraftKey(target, startId);
    if (importsFiles) {
      const outgoing = threadDraftKey(target, `${OUTGOING_THREAD_PREFIX}${clientMessageId}`);
      outgoingDrafts.set(clientMessageId, outgoing);
      moveDraft(key, outgoing);
    } else {
      updateDraft(key, () => EMPTY_DRAFT);
      if (dropped.length) discard(dropped, target.serverId);
    }
    pendingSends.add(
      currentKey(startKey),
      {
        clientMessageId,
        draft: sent,
        // An image with no words has no name before it imported.
        text: text || t("composer.reply.attachment"),
        retrySafe: startRetrySafe(target.serverId),
        serverId: target.serverId,
      },
      async (pending) => {
        const outgoing = outgoingDrafts.get(clientMessageId);
        let message = { text: pending.text, draft: pending.draft };
        if (outgoing) {
          await importsEnded(outgoing);
          // The user took the message back during the import.
          if (!outgoingDrafts.delete(clientMessageId)) return { error: "" };
          const complete = draftMessage(outgoing);
          updateDraft(outgoing, () => EMPTY_DRAFT);
          if (complete.dropped.length) discard(complete.dropped, target.serverId);
          if (!complete.text) return { error: t("composer.error.keepAttachments") };
          message = { text: complete.text, draft: complete.sent };
          pendingSends.update(clientMessageId, message);
        }
        const result = await starts.deliver(
          startId,
          message.text,
          message.draft.attachments.map((attachment) => attachment.id),
          null,
          undefined,
          undefined,
          undefined,
          clientMessageId,
        );
        if ("error" in result) {
          if (!isConnectionLoss(result.reference)) playActionSound("error");
          return { error: result.error ?? "", ...(result.reference != null ? { reference: result.reference } : {}) };
        }
        if (result.startedTaskId) {
          const startedKey = threadDraftKey(target, result.startedTaskId);
          pendingSends.move(startKey, startedKey);
          moveDraft(startKey, startedKey);
          movedDrafts.set(startKey, startedKey);
          starts.finish(startId);
        }
        return { messageId: result.messageId };
      },
    );
    return true;
  }

  /** A thread that starts and has no message left is a new thread again, with what its message box holds. */
  function endEmptyStart(key: string): void {
    const threads = deps.props.threads;
    const target = currentConversationTarget(deps.props);
    if (!threads?.starting || !threads.starts || !target || deps.pendingSends?.hasUnsent(key) !== false) return;
    if (key !== threadDraftKey(target, threads.starting.id)) return;
    const restored = threads.starts.cancel(threads.starting.id);
    if (restored) moveDraft(key, threadDraftKey(target, restored));
  }

  function threadDelivery(
    threads: Pick<ConversationThreads, "onSend" | "onDeliver">,
    key: string,
    target: ConversationTarget,
    pendingSends: PendingSendStore,
    queueOnly?: boolean,
    steer?: boolean,
  ): DeliverPendingSend {
    const deliverFn = threads.onDeliver;
    const sendFn = threads.onSend;
    return async (pending) => {
      const attachmentIds = pending.draft.attachments.map((attachment) => attachment.id);
      const result: ThreadSendResult = deliverFn
        ? await deliverFn(
            pending.text,
            attachmentIds,
            pending.draft.replyToMessageId,
            pending.draft.createArtifact,
            queueOnly,
            steer,
            pending.clientMessageId,
          )
        : (await sendFn(
              pending.text,
              attachmentIds,
              pending.draft.replyToMessageId,
              pending.draft.createArtifact,
              queueOnly,
              steer,
            ))
          ? { messageId: "" }
          : { error: t("conversation.threads.error.send") };
      if ("error" in result) {
        playActionSound("error");
        return {
          error: result.error ?? "",
          ...(result.reference != null ? { reference: result.reference } : {}),
        };
      }
      if (result.startedTaskId) {
        pendingSends.move(key, threadDraftKey(target, result.startedTaskId));
      }
      return { messageId: result.messageId };
    };
  }

  function retryPendingSend(
    key: string,
    clientMessageId: string,
    threads?: Pick<ConversationThreads, "onSend" | "onDeliver">,
  ): void {
    const target = currentConversationTarget(deps.props);
    const store = deps.pendingSends;
    if (store)
      store.retry(key, clientMessageId, threads && target ? threadDelivery(threads, key, target, store) : undefined);
  }

  /** Puts a failed side-thread send back in its composer. The composer must be empty, so nothing is lost. */
  function editPendingSend(key: string, clientMessageId: string): void {
    if (!deps.pendingSends || deps.draftLocked?.(key)) return;
    const current = draft(key);
    if (current.text.trim() || current.attachments.length > 0) return;
    const removed = deps.pendingSends.remove(key, clientMessageId, true);
    if (!removed) return;
    const outgoing = outgoingDrafts.get(clientMessageId);
    if (outgoing) {
      // The files that came, and the ones that still import, go back with the text.
      outgoingDrafts.delete(clientMessageId);
      moveDraft(outgoing, key);
    } else updateDraft(key, () => removed.draft);
    const open = key === openDraftKey();
    endEmptyStart(key);
    if (open) deps.requestFocus?.();
  }

  function dismissPendingSend(key: string, clientMessageId: string): void {
    const removed = deps.pendingSends?.remove(key, clientMessageId);
    const target = currentConversationTarget(deps.props);
    if (!removed) return;
    const outgoing = outgoingDrafts.get(clientMessageId);
    if (outgoing) {
      outgoingDrafts.delete(clientMessageId);
      dismissedDrafts.add(outgoing);
      if (target) discard(draft(outgoing).attachments, target.serverId);
      updateDraft(outgoing, () => EMPTY_DRAFT);
    } else if (target && removed.draft.attachments.length) {
      discard(removed.draft.attachments, target.serverId);
    }
    endEmptyStart(key);
  }

  /**
   * Pastes a copy from a message box, as in the agent's own chat: each file imports again into this
   * draft and takes the place of its reference in the copied text. When no file comes, the text comes
   * with the file names.
   */
  async function pasteCopy(
    copy: Pick<PastedComposerCopy, "files" | "text" | "sourceIds">,
    selection: ComposerSelection,
    key = openDraftKey(),
  ): Promise<ComposerPasteResult | undefined> {
    const target = currentConversationTarget(deps.props);
    if (!key || !target) return;
    const before = draft(key).text;
    const requestId = crypto.randomUUID();
    const into = () => imports.get(requestId)?.key ?? key;
    const fallback = () =>
      copy.text ? insertText(into(), expandAttachmentReferences(copy.text), { before, selection }) : undefined;
    if (!acceptsFiles()) return fallback();
    trackImport(requestId, key);
    try {
      const imported = await importPastedFiles(
        copy.files,
        () => draft(into()).attachments.length,
        (data) => conversationRuntime(deps.props).agent.importAttachmentData(data, target.serverId),
      );
      const available = dismissedDrafts.has(into())
        ? 0
        : Math.max(0, INPUT_LIMITS.attachments - draft(into()).attachments.length);
      const accepted = imported.slice(0, available);
      discard(imported.slice(available), target.serverId);
      if (!accepted.length) return fallback();
      const replacements = new Map(copy.sourceIds.map((id, index) => [id, accepted[index]]));
      const text = rewriteAttachmentReferences(copy.text, (reference) => {
        const attachment = replacements.get(reference.attachmentId);
        return attachment ? { attachmentId: attachment.id, name: attachment.name } : null;
      });
      const result = insertAtSelection(draft(into()).text, text, { before, selection });
      if (result.value.length > INPUT_LIMITS.messageText) {
        discard(accepted, target.serverId);
        actionToast.error(t("error.agent.messageTooLong"));
        return;
      }
      updateDraft(into(), (current) => ({
        ...current,
        text: result.value,
        attachments: [...current.attachments, ...accepted],
      }));
      return result;
    } catch (error) {
      actionToast.error(errorMessage(error, t("composer.error.keepAttachments")));
      return fallback();
    } finally {
      releaseImport(requestId);
    }
  }

  /**
   * A cut moves its files with the text, as in the agent's own chat. The draft drops each file that
   * `remaining` no longer names, and discards it after the copy read its bytes. A file that the copy
   * could not read comes back.
   */
  function releaseCut(
    key: string | undefined,
    attachments: readonly DraftAttachment[],
    remaining: string,
    copied: Promise<ReadonlySet<string>>,
  ): void {
    const target = currentConversationTarget(deps.props);
    if (!key || !target || deps.draftLocked?.(key)) return;
    const referenced = attachmentReferenceIds(remaining);
    const released = new Set(attachments.map((attachment) => attachment.id).filter((id) => !referenced.has(id)));
    if (!released.size) return;
    updateDraft(key, (current) => ({
      ...current,
      attachments: current.attachments.filter((attachment) => !released.has(attachment.id)),
    }));
    void copied.then((read) => {
      const unread = attachments.filter((attachment) => released.has(attachment.id) && !read.has(attachment.id));
      if (unread.length)
        updateDraft(key, (current) => {
          const present = new Set(current.attachments.map((attachment) => attachment.id));
          return {
            ...current,
            attachments: [...current.attachments, ...unread.filter((attachment) => !present.has(attachment.id))],
          };
        });
      for (const id of released)
        if (read.has(id) && !deps.keepsAttachment?.(id))
          void conversationRuntime(deps.props)
            .agent.discardDraftAttachment(id, target.serverId)
            .catch(() => {});
    });
  }

  /**
   * Opens the Photos grid of macOS for this draft, as in the agent's own chat. The chosen photos land in
   * the draft like picked files, and a cancel changes nothing.
   */
  async function choosePhotos(key = openDraftKey()): Promise<void> {
    const target = currentConversationTarget(deps.props);
    const choose = conversationRuntime(deps.props).agent.chooseAttachments;
    if (!key || !target || !choose) return;
    const limit = INPUT_LIMITS.attachments - draft(key).attachments.length;
    if (limit < 1) {
      actionToast.error(t("error.attachment.tooMany", { limit: INPUT_LIMITS.attachments }));
      return;
    }
    const requestId = crypto.randomUUID();
    trackImport(requestId, key);
    try {
      const attachments = await choose({ filter: "photos", limit }, target.serverId);
      if (attachments.length) addFiles(imports.get(requestId)?.key ?? key, target.serverId, attachments);
    } catch (error) {
      actionToast.error(errorMessage(error, t("error.attachment.photoPickerFailed")));
    } finally {
      releaseImport(requestId);
    }
  }

  /**
   * Sends one message with one file to a side thread, such as the steps of a browser task that the
   * user showed. False when the file did not import or the thread did not take the message.
   */
  async function sendFile(thread: Pick<ConversationThreads, "onSend">, body: string, file: File): Promise<boolean> {
    const target = currentConversationTarget(deps.props);
    if (!target || !acceptsFiles()) return false;
    const [attachment] = await importPastedFiles(
      [file],
      () => 0,
      (data) => conversationRuntime(deps.props).agent.importAttachmentData(data, target.serverId),
    ).catch(() => []);
    if (!attachment) return false;
    const sent = await thread.onSend(`${body} ${serializeAttachmentReference(attachment.name, attachment.id)}`, [
      attachment.id,
    ]);
    if (!sent) discard([attachment], target.serverId);
    return sent;
  }

  return {
    openDraftKey,
    moveDraft,
    /** The draft that a key names now: the draft of a thread that starts moves to its task. */
    currentKey,
    importing,
    pasteCopy,
    releaseCut,
    choosePhotos,
    sendFile,
    sideDraftKey,
    draft,
    rowImages,
    pendingImages,
    removeAttachment,
    addFiles,
    pasteFiles,
    claimImport,
    releaseImport,
    importsEnded,
    setText,
    setCreateArtifact,
    setReply,
    send,
    retryPendingSend,
    editPendingSend,
    dismissPendingSend,
  };
}
