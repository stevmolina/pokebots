import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { MobileConversationStore } from "../apps/mobile/src/features/workspace/model/conversation-store.ts";

const store = new MobileConversationStore(() => () => undefined);
const agentId = "synthetic";
const message = { id: "removed", author: "user", text: "old", status: "completed", createdAt: "2026-01-01" };
const page = {
  agentId,
  threadId: "main",
  activeTurnId: null,
  revision: 1,
  messages: [message],
  references: { removed: message },
  pageInfo: { hasOlder: false, olderCursor: null },
};
store.restore(page);
const started = Promise.withResolvers();
const stale = Promise.withResolvers();
const fresh = { ...page, revision: 2, messages: [{ ...message, id: "kept" }], references: {} };
let reads = 0;
const seen = [];
const stop = store.subscribe(agentId, () => seen.push(store.cachedPage(agentId)?.messages.map((item) => item.id)));
const pending = store.loadLatest(
  agentId,
  async () => {
    reads++;
    if (reads > 1) return fresh;
    started.resolve();
    return stale.promise;
  },
  () => true,
);
await started.promise;
store.removeMessage(agentId, message.id);
seen.length = 0;
stale.resolve(page);
await pending;
assert.ok(seen.every((ids) => !ids?.includes(message.id)));
const saved = store.cachedPage(agentId);
assert.deepEqual(
  saved.messages.map((item) => item.id),
  ["kept"],
);
assert.deepEqual(saved.references, {});
stop();
const reopened = new MobileConversationStore(() => () => undefined);
reopened.restore(saved);
assert.deepEqual(
  reopened.get(agentId).messages.map((item) => item.id),
  ["kept"],
);
const history = new MobileConversationStore(() => () => undefined);
history.restore({ ...page, pageInfo: { hasOlder: true, olderCursor: "cursor" } });
const earlier = Promise.withResolvers();
const reading = history.loadOlder(
  agentId,
  () => earlier.promise,
  () => true,
);
assert.equal(history.get(agentId).olderLoading, true);
history.removeMessage(agentId, message.id);
earlier.resolve(page);
await reading;
assert.equal(history.get(agentId).olderLoading, false);
assert.deepEqual(history.get(agentId).messages, []);
assert.deepEqual(history.get(agentId).references, {});
const out = ".openbot-build/mobile-deleted-history";
mkdirSync(out, { recursive: true });
writeFileSync(
  `${out}/report.json`,
  JSON.stringify({ reads, seen, olderPageDiscarded: true, restored: saved.messages.map((item) => item.id) }),
);
console.log("PASS deleted history");
