import { serializeAttachmentReference } from "@pokebots/contracts/attachment-references";
import { type AgentTask, type DraftAttachment, LOCAL_SERVER_ID } from "@pokebots/contracts/ipc";
import type { AgentMessage } from "@pokebots/ui/data";
import { DRAFT_THREAD_ID } from "@pokebots/ui/features/conversation/threads/thread-types";
import { createRoot, createSignal, flush } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { threadDraftKey } from "../conversation-keys";
import type { ComposerDraft, SendMessageResult, ThreadSendResult } from "../conversation-types";
import { createPendingSendStore, PENDING_SEND_ID_PREFIX } from "./pending-send-store";
import { createThreadComposerActions, type ThreadComposerProps } from "./thread-composer-actions";
import { createThreadPendingView } from "./thread-pending-sends";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushAsync(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  flush();
  flush();
}

function makeTask(id: string, overrides: Partial<AgentTask> = {}): AgentTask {
  return {
    id,
    agentId: "agent-1",
    threadId: `thread-${id}`,
    title: `Thread ${id}`,
    origin: "user",
    state: "idle",
    activeTurnId: null,
    outcome: null,
    hold: null,
    error: null,
    progress: null,
    queuedMessages: [],
    createdAt: "2026-12-08T00:00:00.000Z",
    updatedAt: "2026-12-08T00:00:00.000Z",
    closedAt: null,
    ...overrides,
  };
}

function makeUserMessage(id: string, body: string): AgentMessage {
  return {
    id,
    author: "you",
    body,
    time: "12:00",
    createdAt: "2026-12-08T00:00:01.000Z",
  };
}

function makeAttachment(id: string, name = "report.pdf"): DraftAttachment {
  return {
    id,
    name,
    mimeType: "application/pdf",
    size: 1024,
    kind: "file",
    previewKind: "none",
    previewUrl: null,
  };
}

function makeHarness(options?: {
  openTask?: AgentTask | null;
  discardDraftAttachment?: (id: string, serverId?: string) => Promise<void>;
}) {
  const pendingSends = createPendingSendStore();
  const [threadDrafts, setThreadDrafts] = createSignal<Record<string, ComposerDraft>>({});
  const [pastePreviews, setPastePreviews] = createSignal<readonly never[]>([]);
  const [openTask, setOpenTask] = createSignal<AgentTask | null>(options?.openTask ?? makeTask("task-a"));
  const requestFocus = vi.fn();
  const discardDraftAttachment = options?.discardDraftAttachment ?? vi.fn(async () => {});

  const props: ThreadComposerProps = {
    agent: { id: "agent-1" },
    server: { id: LOCAL_SERVER_ID, kind: "local" },
    get threads() {
      return {
        open: openTask(),
        acceptsFiles: true,
        acceptsReplies: true,
      };
    },
  };

  const threadComposer = createThreadComposerActions({
    props,
    threadDrafts,
    setThreadDrafts,
    pastePreviews,
    setPastePreviews,
    pendingSends,
    requestFocus,
    discardAttachment: discardDraftAttachment,
  });

  const target = { agentId: "agent-1", serverId: LOCAL_SERVER_ID };
  return {
    pendingSends,
    threadDrafts,
    setThreadDrafts,
    threadComposer,
    target,
    openTask,
    setOpenTask,
    requestFocus,
    discardDraftAttachment,
  };
}

describe("side-thread optimistic sends", () => {
  it("shows the user message immediately on send and hands off cleanly when the host transcript arrives", async () => {
    const setup = createRoot((dispose) => {
      const h = makeHarness();
      const key = threadDraftKey(h.target, "task-a");
      const [hostMessages, setHostMessages] = createSignal<AgentMessage[]>([
        makeUserMessage("old-1", "Earlier message"),
      ]);
      const view = createThreadPendingView({
        pendingSends: h.pendingSends,
        draftKey: () => key,
        hostMessages,
        queuedDeliveries: () => [],
        canEdit: () => !h.threadComposer.draft(key).text.trim(),
        onRetry: (k, id) => h.threadComposer.retryPendingSend(k, id),
        onEdit: (k, id) => h.threadComposer.editPendingSend(k, id),
        onDismiss: (k, id) => h.threadComposer.dismissPendingSend(k, id),
      });
      return { dispose, h, key, setHostMessages, view };
    });

    try {
      const { h, key, setHostMessages, view } = setup;
      const att = makeAttachment("att-1", "spec.pdf");
      const bodyWithRef = `Check this ${serializeAttachmentReference(att.name, att.id)}`;
      h.setThreadDrafts(() => ({
        [key]: {
          text: bodyWithRef,
          attachments: [att],
          replyToMessageId: "old-1",
          createArtifact: false,
        },
      }));

      const delivery = deferred<ThreadSendResult>();
      const onDeliver = vi.fn(() => delivery.promise);

      const sent = await h.threadComposer.send(
        { onSend: async () => true, onDeliver, open: h.openTask() },
        bodyWithRef,
        key,
      );
      expect(sent).toBe(true);
      flush();

      // Draft cleared immediately, optimistic bubble appears immediately with attachment and reply.
      expect(h.threadComposer.draft(key).text).toBe("");
      expect(h.threadComposer.draft(key).attachments).toEqual([]);
      expect(view.messages()).toHaveLength(2);
      const pendingRow = view.messages()[1];
      expect(pendingRow).toBeDefined();
      if (!pendingRow) throw new Error("expected pending row");
      expect(pendingRow.id.startsWith(PENDING_SEND_ID_PREFIX)).toBe(true);
      expect(pendingRow.body).toBe(bodyWithRef);
      expect(pendingRow.attachments).toEqual([att]);
      expect(pendingRow.replyToMessageId).toBe("old-1");
      expect(view.pendingSends.status(pendingRow.id)?.state).toBe("sending");

      // Host accepts the send and returns delivery id, but transcript hasn't arrived yet.
      delivery.resolve({ messageId: "delivery-100" });
      await flushAsync();

      // Pending row stays visible until the host transcript includes delivery-100 (zero disappearance).
      expect(view.messages()).toHaveLength(2);
      expect(view.messages()[1]?.id).toBe(pendingRow.id);
      expect(view.pendingSends.status(pendingRow.id)).toBeUndefined();

      // Host transcript arrives with delivery-100.
      const hostMsg = makeUserMessage("delivery-100", bodyWithRef);
      setHostMessages((prev) => [...prev, hostMsg]);
      flush();
      flush();

      // Zero duplication: exactly 2 messages (old-1 and delivery-100).
      expect(view.messages().map((m) => m.id)).toEqual(["old-1", "delivery-100"]);
      // Zero flicker: the host message inherits the pending row's DOM key.
      expect(view.pendingSends.rowKey?.(hostMsg)).toBe(pendingRow.id);
      // Pending store settled cleanly.
      expect(h.pendingSends.list(key)).toHaveLength(0);
    } finally {
      setup.dispose();
    }
  });

  it("handles failed send with Retry (reusing clientMessageId), Edit, and Dismiss", async () => {
    const discard = vi.fn(async () => {});
    const setup = createRoot((dispose) => {
      const h = makeHarness({ discardDraftAttachment: discard });
      const key = threadDraftKey(h.target, "task-a");
      const [hostMessages, setHostMessages] = createSignal<AgentMessage[]>([]);
      const view = createThreadPendingView({
        pendingSends: h.pendingSends,
        draftKey: () => key,
        hostMessages,
        queuedDeliveries: () => [],
        canEdit: () => {
          const d = h.threadComposer.draft(key);
          return !d.text.trim() && d.attachments.length === 0;
        },
        onRetry: (k, id) => h.threadComposer.retryPendingSend(k, id),
        onEdit: (k, id) => h.threadComposer.editPendingSend(k, id),
        onDismiss: (k, id) => h.threadComposer.dismissPendingSend(k, id),
      });
      return { dispose, h, key, setHostMessages, view };
    });

    try {
      const { h, key, setHostMessages, view } = setup;
      const receivedClientIds: (string | undefined)[] = [];
      let attempt = 0;
      const onDeliver = vi.fn(
        async (
          _text: string,
          _ids: string[],
          _reply: string | null | undefined,
          _artifact: boolean | undefined,
          _queueOnly: boolean | undefined,
          _steer: boolean | undefined,
          clientMessageId: string | undefined,
        ): Promise<ThreadSendResult> => {
          receivedClientIds.push(clientMessageId);
          attempt += 1;
          if (attempt === 1) return { error: "Host unreachable", reference: "ERR-99" };
          return { messageId: "delivery-retry-ok" };
        },
      );

      h.setThreadDrafts(() => ({
        [key]: { text: "Retry me", attachments: [], replyToMessageId: null, createArtifact: false },
      }));

      await h.threadComposer.send({ onSend: async () => true, onDeliver, open: h.openTask() }, "Retry me", key);
      await flushAsync();

      // Failed state shows error, reference, retrySafe, and canEdit.
      expect(view.messages()).toHaveLength(1);
      const failedRow = view.messages()[0];
      if (!failedRow) throw new Error("expected failed row");
      const status = view.pendingSends.status(failedRow.id);
      if (!status) throw new Error("expected failed status");
      expect(status.state).toBe("failed");
      expect(status.error).toBe("Host unreachable");
      expect(status.errorReference).toBe("ERR-99");
      expect(status.retrySafe).toBe(true);
      expect(view.pendingSends.canEdit).toBe(true);

      // Retry reuses the exact same clientMessageId and succeeds.
      view.pendingSends.onRetry(status.clientMessageId);
      await flushAsync();
      expect(receivedClientIds).toHaveLength(2);
      expect(receivedClientIds[1]).toBe(receivedClientIds[0]);

      setHostMessages([makeUserMessage("delivery-retry-ok", "Retry me")]);
      flush();
      flush();
      expect(h.pendingSends.list(key)).toHaveLength(0);

      // Now test Edit recovery: composer non-empty blocks Edit; empty composer restores draft and focuses.
      const failAlways = vi.fn(async (): Promise<ThreadSendResult> => ({ error: "Offline" }));
      const att = makeAttachment("att-edit", "notes.txt");
      const editBody = `Edit me ${serializeAttachmentReference(att.name, att.id)}`;
      h.setThreadDrafts(() => ({
        [key]: {
          text: editBody,
          attachments: [att],
          replyToMessageId: "delivery-retry-ok",
          createArtifact: true,
        },
      }));
      await h.threadComposer.send(
        { onSend: async () => true, onDeliver: failAlways, open: h.openTask() },
        editBody,
        key,
      );
      await flushAsync();

      const failedForEdit = h.pendingSends.list(key)[0];
      if (!failedForEdit) throw new Error("expected failed send for edit");
      expect(failedForEdit.state).toBe("failed");

      // Typing in the composer prevents Edit from overwriting the new draft.
      h.threadComposer.setText(key, "Unsaved text");
      flush();
      expect(view.pendingSends.canEdit).toBe(false);
      view.pendingSends.onEdit(failedForEdit.clientMessageId);
      expect(h.threadComposer.draft(key).text).toBe("Unsaved text");
      expect(h.pendingSends.list(key)).toHaveLength(1);

      // Clearing composer allows Edit to restore the failed draft and focus the composer.
      h.threadComposer.setText(key, "");
      flush();
      expect(view.pendingSends.canEdit).toBe(true);
      view.pendingSends.onEdit(failedForEdit.clientMessageId);
      flush();
      expect(h.pendingSends.list(key)).toHaveLength(0);
      expect(h.threadComposer.draft(key)).toEqual({
        text: editBody,
        attachments: [att],
        replyToMessageId: "delivery-retry-ok",
        createArtifact: true,
      });
      expect(h.requestFocus).toHaveBeenCalledTimes(1);

      // Re-send to fail again, then Dismiss discards the attachment.
      await h.threadComposer.send(
        { onSend: async () => true, onDeliver: failAlways, open: h.openTask() },
        editBody,
        key,
      );
      await flushAsync();
      const failedForDismiss = h.pendingSends.list(key)[0];
      if (!failedForDismiss) throw new Error("expected failed send for dismiss");
      view.pendingSends.onDismiss(failedForDismiss.clientMessageId);
      flush();
      expect(h.pendingSends.list(key)).toHaveLength(0);
      expect(discard).toHaveBeenCalledWith("att-edit", LOCAL_SERVER_ID);
    } finally {
      setup.dispose();
    }
  });

  it("isolates pending state across different side threads and main chat when switching", async () => {
    const setup = createRoot((dispose) => {
      const h = makeHarness();
      const keyA = threadDraftKey(h.target, "task-a");
      const keyB = threadDraftKey(h.target, "task-b");
      const [activeKey, setActiveKey] = createSignal<string | undefined>(keyA);
      const [hostByKey, setHostByKey] = createSignal<Record<string, AgentMessage[]>>({
        [keyA]: [],
        [keyB]: [],
      });
      const view = createThreadPendingView({
        pendingSends: h.pendingSends,
        draftKey: activeKey,
        hostMessages: () => hostByKey()[activeKey() ?? ""] ?? [],
        queuedDeliveries: () => [],
        canEdit: () => true,
        onRetry: (k, id) => h.threadComposer.retryPendingSend(k, id),
        onEdit: (k, id) => h.threadComposer.editPendingSend(k, id),
        onDismiss: (k, id) => h.threadComposer.dismissPendingSend(k, id),
      });
      return { dispose, h, keyA, keyB, setActiveKey, setHostByKey, view };
    });

    try {
      const { h, keyA, keyB, setActiveKey, setHostByKey, view } = setup;

      // Add a main-chat pending send to verify zero collision with side threads.
      const mainDeferred = deferred<SendMessageResult>();
      h.pendingSends.add(
        h.target,
        {
          draft: { text: "Main chat msg", attachments: [], replyToMessageId: null, createArtifact: false },
          text: "Main chat msg",
          retrySafe: true,
        },
        () => mainDeferred.promise,
      );

      // Send in thread A (stays in flight).
      const dA = deferred<ThreadSendResult>();
      h.setThreadDrafts((prev) => ({
        ...prev,
        [keyA]: { text: "Message for A", attachments: [], replyToMessageId: null, createArtifact: false },
        [keyB]: { text: "Message for B", attachments: [], replyToMessageId: null, createArtifact: false },
      }));
      await h.threadComposer.send(
        { onSend: async () => true, onDeliver: () => dA.promise, open: makeTask("task-a") },
        "Message for A",
        keyA,
      );
      flush();
      expect(view.messages().map((m) => m.body)).toEqual(["Message for A"]);

      // Switch to thread B: thread A's pending message does NOT leak into thread B.
      setActiveKey(keyB);
      flush();
      expect(view.messages()).toEqual([]);

      // Send in thread B.
      const dB = deferred<ThreadSendResult>();
      await h.threadComposer.send(
        { onSend: async () => true, onDeliver: () => dB.promise, open: makeTask("task-b") },
        "Message for B",
        keyB,
      );
      flush();
      expect(view.messages().map((m) => m.body)).toEqual(["Message for B"]);

      // Switch back to thread A: thread A's pending message is preserved and thread B's does not leak.
      setActiveKey(keyA);
      flush();
      expect(view.messages().map((m) => m.body)).toEqual(["Message for A"]);

      // Main chat still has its own independent pending send.
      expect(h.pendingSends.list(h.target).map((s) => s.text)).toEqual(["Main chat msg"]);

      // Settle thread A without affecting thread B or main chat.
      dA.resolve({ messageId: "del-a" });
      await flushAsync();
      setHostByKey((prev) => ({ ...prev, [keyA]: [makeUserMessage("del-a", "Message for A")] }));
      flush();
      flush();
      expect(h.pendingSends.list(keyA)).toHaveLength(0);
      expect(h.pendingSends.list(keyB)).toHaveLength(1);
      expect(h.pendingSends.list(h.target)).toHaveLength(1);
    } finally {
      setup.dispose();
    }
  });

  it("transfers a new-thread draft pending send to the created task and settles via content fallback", async () => {
    const setup = createRoot((dispose) => {
      const h = makeHarness({ openTask: null });
      const draftKey = threadDraftKey(h.target, DRAFT_THREAD_ID);
      const startedKey = threadDraftKey(h.target, "task-new");
      const [activeKey, setActiveKey] = createSignal<string | undefined>(draftKey);
      const [hostMessages, setHostMessages] = createSignal<AgentMessage[]>([]);

      const view = createThreadPendingView({
        pendingSends: h.pendingSends,
        draftKey: activeKey,
        hostMessages,
        queuedDeliveries: () => [],
        canEdit: () => true,
        onRetry: (k, id) => h.threadComposer.retryPendingSend(k, id),
        onEdit: (k, id) => h.threadComposer.editPendingSend(k, id),
        onDismiss: (k, id) => h.threadComposer.dismissPendingSend(k, id),
      });
      return { dispose, h, draftKey, startedKey, setActiveKey, setHostMessages, view };
    });

    try {
      const { h, draftKey, startedKey, setActiveKey, setHostMessages, view } = setup;
      const startDeferred = deferred<ThreadSendResult>();
      h.setThreadDrafts(() => ({
        [draftKey]: { text: "Start this thread", attachments: [], replyToMessageId: null, createArtifact: false },
      }));

      await h.threadComposer.send(
        { onSend: async () => true, onDeliver: () => startDeferred.promise, open: null },
        "Start this thread",
        draftKey,
      );
      flush();

      // Immediately visible in the draft thread view.
      expect(view.messages()).toHaveLength(1);
      const pendingId = view.messages()[0]?.id ?? "";
      expect(pendingId.startsWith(PENDING_SEND_ID_PREFIX)).toBe(true);

      // startTask finishes, creates task-new, and switches active tab to task-new.
      startDeferred.resolve({ messageId: "", startedTaskId: "task-new" });
      await flushAsync();
      setActiveKey(startedKey);
      flush();

      // Pending send moved seamlessly to task-new while its transcript is still loading.
      expect(h.pendingSends.list(draftKey)).toHaveLength(0);
      expect(h.pendingSends.list(startedKey)).toHaveLength(1);
      expect(view.messages().map((m) => m.id)).toEqual([pendingId]);

      // Transcript arrives for task-new with the user's message: hands off via content fallback.
      const hostMsg = makeUserMessage("srv-first-msg", "Start this thread");
      setHostMessages([hostMsg]);
      flush();
      flush();

      expect(view.messages().map((m) => m.id)).toEqual(["srv-first-msg"]);
      expect(view.pendingSends.rowKey?.(hostMsg)).toBe(pendingId);
      expect(h.pendingSends.list(startedKey)).toHaveLength(0);
    } finally {
      setup.dispose();
    }
  });
});
