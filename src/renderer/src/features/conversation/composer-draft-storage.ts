import { rewriteAttachmentReferences } from "@pokebots/contracts/attachment-references";
import { isDynamicRecord, isString } from "@pokebots/contracts/runtime-values";
import { DRAFT_THREAD_ID } from "@pokebots/ui/features/conversation/threads/thread-types";
import { createEffect, onCleanup } from "solid-js";
import { isStartingThreadId } from "../agent-threads/starting-threads";
import { windowNavigationStorage } from "../window/chat-window";
import { EMPTY_DRAFT } from "./composer-draft";
import { composerDraftKey, OUTGOING_THREAD_PREFIX } from "./conversation-keys";
import type { ComposerDraft } from "./conversation-types";

import type { PendingSend } from "./stores/pending-send-store";

const COMPOSER_DRAFTS_STORAGE_KEY = "openbot:composer-drafts";
const WRITE_DELAY_MS = 300;

type Drafts = Record<string, ComposerDraft>;

export interface StoredComposerDrafts {
  pending?: Record<string, PendingSend[]>;
  agents: Drafts;
  channels: Drafts;
  /** The message box of each side thread, keyed by `threadDraftKey`. */
  threads: Drafts;
}

interface ComposerDraftOwner {
  drafts: () => Drafts;
  channelDrafts: () => Drafts;
  threadDrafts: () => Drafts;
  editingAgentId: () => string | null;
  editingServerId: () => string | null;
  editingDraftBackup: () => ComposerDraft | null;
  /** The queue edit in a side thread's message box, and the draft that it restores when it ends. */
  threadQueueEdit: () => { draftKey: string; backup: ComposerDraft } | null;
  /** Messages that left the composer but that the host has not confirmed, per chat, oldest first. */
  pendingRows: () => Record<string, PendingSend[]>;
}

/**
 * Unsent composer text from the last session, so an update mid-message loses nothing.
 *
 * Only the text is kept. The main process deletes draft attachment files at startup, so a restored
 * attachment would point at nothing: its inline reference becomes its name. A reply target is not
 * kept either, because the message it names may not be loaded, and the user could not see or cancel
 * the reply.
 */
export function readStoredComposerDrafts(): StoredComposerDrafts {
  try {
    return decodeStoredDrafts(JSON.parse(windowNavigationStorage().getItem(COMPOSER_DRAFTS_STORAGE_KEY) ?? "null"));
  } catch {
    return { agents: {}, channels: {}, threads: {} };
  }
}

function decodeStoredDrafts(value: unknown): StoredComposerDrafts {
  return isDynamicRecord(value)
    ? {
        pending: decodePending(value.pending),
        agents: decodeDrafts(value.agents),
        channels: decodeDrafts(value.channels),
        threads: decodeThreadDrafts(value.threads),
      }
    : { agents: {}, channels: {}, threads: {} };
}

/**
 * Writes the drafts shortly after each change, and at once when the window goes away.
 *
 * A queue edit stores its own draft (`QUEUE_EDIT_STORAGE_KEY`, or `THREAD_QUEUE_EDIT_STORAGE_KEY` in a
 * side thread), so for that conversation this keeps the draft the edit restores when it ends.
 */
export function writeComposerDraftsOnChange(owner: ComposerDraftOwner): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const write = () => {
    clearTimeout(timer);
    timer = undefined;
    const agents = { ...owner.drafts() };
    const editAgentId = owner.editingAgentId();
    const editServerId = owner.editingServerId();
    if (editAgentId && editServerId)
      agents[composerDraftKey({ agentId: editAgentId, serverId: editServerId })] =
        owner.editingDraftBackup() ?? EMPTY_DRAFT;
    const threads = { ...owner.threadDrafts() };
    const threadEdit = owner.threadQueueEdit();
    if (threadEdit) threads[threadEdit.draftKey] = threadEdit.backup;
    try {
      windowNavigationStorage().setItem(
        COMPOSER_DRAFTS_STORAGE_KEY,
        JSON.stringify({
          pending: storablePending(owner.pendingRows()),
          agents: storableDrafts(agents),
          channels: storableDrafts(owner.channelDrafts()),
          threads: storableThreadDrafts(withoutStartingThreads(threads)),
        }),
      );
    } catch {
      // Storage is full or unavailable. The drafts stay in memory for this session.
    }
  };
  createEffect(
    () =>
      [
        owner.drafts(),
        owner.channelDrafts(),
        owner.threadDrafts(),
        owner.editingAgentId(),
        owner.editingDraftBackup(),
        owner.threadQueueEdit(),
        storablePending(owner.pendingRows()),
      ] as const,
    () => {
      clearTimeout(timer);
      timer = setTimeout(write, WRITE_DELAY_MS);
    },
    { defer: true },
  );
  const flush = () => {
    if (timer !== undefined) write();
  };
  window.addEventListener("pagehide", flush);
  onCleanup(() => {
    window.removeEventListener("pagehide", flush);
    flush();
  });
}

// Keep each message separate. A restart loses draft files, reply targets and delivery callbacks.
function storablePending(rows: Record<string, PendingSend[]>) {
  return Object.entries(rows).flatMap(([key, queue]) => {
    const split = key.lastIndexOf("\0") + 1;
    const starting = split > 0 && isStartingThreadId(key.slice(split));
    return queue.flatMap((send) => {
      if (send.state === "sent") return [];
      const text = rewriteAttachmentReferences(send.draft.text.trim() ? send.draft.text : send.text, () => null);
      // A retry must reproduce the whole request. Otherwise offer Edit and Dismiss only.
      const needsEdit =
        starting ||
        Boolean(send.voiceRecordingDraftId || send.draft.replyToMessageId || send.draft.createArtifact) ||
        send.draft.attachments.length > 0 ||
        text.trim() !== send.text.trim();
      if (!text.trim()) return [];
      return [
        {
          key: starting ? key.slice(0, split) + DRAFT_THREAD_ID : key,
          text,
          serverId: send.serverId,
          clientMessageId: send.clientMessageId,
          createdAt: send.createdAt,
          retrySafe: !needsEdit && send.retrySafe,
          deliveryUnconfirmed: !needsEdit && (send.deliveryUnconfirmed || send.state === "sending"),
        },
      ];
    });
  });
}

function decodePending(value: unknown): Record<string, PendingSend[]> {
  const rows = new Map<string, PendingSend[]>();
  const seen = new Set<string>();
  if (!Array.isArray(value)) return {};
  for (const row of value) {
    if (
      !isDynamicRecord(row) ||
      !isString(row.key) ||
      !isString(row.text) ||
      !row.text.trim() ||
      !isString(row.clientMessageId) ||
      seen.has(row.clientMessageId) ||
      !isString(row.createdAt) ||
      !Number.isFinite(Date.parse(row.createdAt)) ||
      !(row.serverId === null || isString(row.serverId))
    )
      continue;
    seen.add(row.clientMessageId);
    const queue = rows.get(row.key) ?? [];
    queue.push({
      clientMessageId: row.clientMessageId,
      serverId: row.serverId,
      createdAt: row.createdAt,
      draft: { ...EMPTY_DRAFT, text: row.text },
      text: row.text.trim(),
      retrySafe: row.retrySafe === true,
      deliveryUnconfirmed: row.deliveryUnconfirmed === true,
      state: "failed",
      error: null,
      errorReference: null,
      messageId: null,
      check: null,
      voiceRecordingDraftId: null,
      queued: false,
      late: false,
      starting: false,
    });
    rows.set(row.key, queue);
  }
  return Object.fromEntries(rows);
}

function storableDrafts(drafts: Drafts): Record<string, { text: string }> {
  return Object.fromEntries(
    Object.entries(drafts).flatMap(([key, draft]) => {
      const text = rewriteAttachmentReferences(draft.text, () => null);
      return text.trim() ? [[key, { text }]] : [];
    }),
  );
}

/**
 * A thread that the host did not confirm is gone after a restart. Its text goes to the new thread of its
 * agent, as the text of each other message that did not arrive goes back to its message box.
 */
function withoutStartingThreads(threads: Drafts): Drafts {
  const kept: Drafts = {};
  const add = (key: string, draft: ComposerDraft) => {
    const held = kept[key];
    kept[key] = held ? { ...held, text: [held.text, draft.text].filter((text) => text.trim()).join("\n\n") } : draft;
  };
  for (const [key, draft] of Object.entries(threads)) {
    const split = key.lastIndexOf("\0") + 1;
    const threadId = key.slice(split);
    // The pending message has the text of a draft that waits for its files.
    if (threadId.startsWith(OUTGOING_THREAD_PREFIX)) continue;
    add(isStartingThreadId(threadId) ? `${key.slice(0, split)}${DRAFT_THREAD_ID}` : key, draft);
  }
  return kept;
}

/** A side thread's draft is stored as its text only, as `storableDrafts` keeps it. */
function storableThreadDrafts(drafts: Drafts): Record<string, string> {
  return Object.fromEntries(Object.entries(storableDrafts(drafts)).map(([key, draft]) => [key, draft.text]));
}

function decodeDrafts(value: unknown): Drafts {
  if (!isDynamicRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, draft]) =>
      isDynamicRecord(draft) && isString(draft.text)
        ? [[key, { text: draft.text, attachments: [], replyToMessageId: null }]]
        : [],
    ),
  );
}

function decodeThreadDrafts(value: unknown): Drafts {
  if (!isDynamicRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, text]) =>
      isString(text) ? [[key, { text, attachments: [], replyToMessageId: null }]] : [],
    ),
  );
}
