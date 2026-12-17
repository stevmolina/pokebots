// Run with bun --conditions=browser scripts/thread-first-send-e2e.ts.
// Use a temporary host, its real attachment store and a stand-in provider. Replay the saved
// messages through the renderer for a local start and a joined start without a delivery id.
import assert from "node:assert/strict";
import { serializeAttachmentReference } from "@pokebots/contracts/attachment-references";
import type { AttachmentSummary, DraftAttachment } from "@pokebots/contracts/ipc";
import { AGENT_THREAD_FILES_ROUTES } from "@pokebots/contracts/team-protocol/agent-thread-files-v1";
import { teamSideRouteCodec } from "@pokebots/contracts/team-protocol/side-routes";
import { createRoot, createSignal, flush } from "solid-js";
import {
  createAgent,
  createHome,
  finish,
  installStandIn,
  pass,
  runCauseEffect,
  waitFor,
} from "./session-runner-e2e-support";

// Load renderer modules by path to keep JSX out of the Node project, as in offline-send-e2e.
interface Row {
  id: string;
  body: string;
  author: string;
  attachments: AttachmentSummary[] | undefined;
}
interface PendingStore {
  add(
    key: string,
    input: {
      text: string;
      draft: { text: string; attachments: DraftAttachment[]; replyToMessageId: null };
      retrySafe: boolean;
    },
    deliver: (pending: { clientMessageId: string }) => Promise<{ messageId: string }>,
  ): void;
  move(from: string, to: string, id: string): void;
}
const stores = "../src/renderer/src/features/conversation/stores";
const { createPendingSendStore }: { createPendingSendStore: () => PendingStore } = await import(
  `${stores}/pending-send-store`
);
const {
  createThreadPendingView,
}: {
  createThreadPendingView(options: {
    pendingSends: PendingStore;
    draftKey: () => string;
    hostMessages: () => Row[];
    queuedDeliveries: () => never[];
  }): { messages: () => readonly Row[] };
} = await import(`${stores}/thread-pending-sends`);

async function replay(text: string, attachments: DraftAttachment[], rows: Row[], messageId: string) {
  const { view, pendingSends, setRows, dispose } = createRoot((dispose) => {
    const pendingSends = createPendingSendStore();
    const [hostMessages, setRows] = createSignal<Row[]>([]);
    const view = createThreadPendingView({
      pendingSends,
      draftKey: () => "thread",
      hostMessages,
      queuedDeliveries: () => [],
    });
    return { view, pendingSends, setRows, dispose };
  });
  try {
    pendingSends.add(
      "draft",
      { text, draft: { text, attachments, replyToMessageId: null }, retrySafe: false },
      async (pending) => {
        pendingSends.move("draft", "thread", pending.clientMessageId);
        return { messageId };
      },
    );
    await new Promise<void>((done) => setImmediate(done));
    flush();
    assert.equal(view.messages().length, 1);
    setRows(rows);
    flush();
    assert.deepEqual(
      view.messages().map((row) => row.id),
      rows.map((row) => row.id),
    );
  } finally {
    dispose();
  }
}

await installStandIn();
const h = await createHome();
let error: string | undefined;
try {
  const { id: agentId } = await createAgent(h, "Photo thread");
  const attachments = await runCauseEffect(
    h.service.prepareImportedAttachments(
      [],
      [1, 2].map((i) => ({
        name: "image.png",
        mimeType: "image/png",
        bytes: Buffer.from([1, 2, i]),
      })),
    ),
  );
  const text = `[turn:images] ${attachments.map((file) => serializeAttachmentReference(file.name, file.id)).join("")}`;
  const input = {
    agentId,
    text,
    attachmentDraftIds: attachments.map((file) => file.id),
    clientMessageId: crypto.randomUUID(),
  };
  const start = () => runCauseEffect(h.service.startTask(input));
  const [task, concurrent] = await Promise.all([start(), start()]);
  const messages = () => h.service.readTask(agentId, task.id).messages;
  await waitFor("the first answer", () => messages().some((message) => message.text === "Done: images"));
  const retry = await start();
  const users = messages().filter((message) => message.author === "user");
  assert.equal(users.length, 1);
  assert.ok(task.firstMessageId);
  assert.equal(task.firstMessageId, users[0]?.id);
  assert.equal(task.firstMessageId, concurrent.firstMessageId);
  assert.equal(task.firstMessageId, retry.firstMessageId);
  assert.deepEqual(
    users[0]?.attachments?.map((file) => file.name),
    ["image.png", "image-2.png"],
  );
  pass("a start and its retries identify one saved message with two images");

  const path = AGENT_THREAD_FILES_ROUTES.start;
  const codec = teamSideRouteCodec(path);
  assert.ok(codec);
  const wire = codec.response(path, 200, task);
  assert.ok(wire && typeof wire === "object" && !("firstMessageId" in wire));
  await h.send(agentId, "[turn:follow] Follow up", task.id);
  const rows = messages().map((message) => ({
    id: message.id,
    body: message.text,
    author: message.author === "user" ? "you" : "agent",
    attachments: message.attachments,
  }));
  assert.equal(rows.filter((row) => row.author === "you").length, 2);
  Object.assign(globalThis, { window: globalThis });
  await replay(text, attachments, rows, task.firstMessageId);
  await replay(text, attachments, rows, "");
  pass("both local and joined threads show the original and the follow-up once");
} catch (cause) {
  error = cause instanceof Error ? (cause.stack ?? cause.message) : String(cause);
} finally {
  await h.close();
  await finish("thread-first-send-e2e", { passed: error === undefined, ...(error ? { error } : {}) });
}
