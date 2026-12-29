import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import type { AgentEvent } from "@pokebots/contracts/ipc";
import { reduceAgentActivity } from "../apps/mobile/src/features/workspace/model/agent-activity";
import { LiveWorkspaceStore } from "../apps/mobile/src/features/workspace/model/live-workspace-store";
import { reduceThreadWaits } from "../apps/mobile/src/features/workspace/model/thread-waits";

const store = new LiveWorkspaceStore();
const send = (event: AgentEvent) => {
  const waits = store.get().threadWaitsByServer.host ?? [];
  store.update("activityByServer", (state) => ({ host: reduceAgentActivity(state.host ?? {}, event, waits) }));
  store.update("threadWaitsByServer", () => ({ host: reduceThreadWaits(waits, event, () => false) }));
  return store.get().activityByServer.host?.bot;
};
const request = { agentId: "bot", threadId: "main", turnId: "turn", requestId: 1, tabId: "tab" };
const resolved = { type: "browser-takeover-resolved", agentId: "bot", requestId: 1 } satisfies AgentEvent;
send({ type: "browser-takeover-requested", request });
const unrelated = send({ type: "agent-input-resolved", kind: "approval", agentId: "bot", requestId: 2 });
const resumed = send(resolved);
const replacement = send({ type: "browser-takeover-requested", request: { ...request, requestId: 3 } });
const late = send(resolved);
assert.equal(send({ type: "browser-takeover-resolved", agentId: "bot", requestId: 3 })?.phase, "working");
const result = {
  unrelated: unrelated?.reason,
  resumed: resumed?.phase,
  replacement: replacement?.reason,
  late: late?.reason,
};
assert.deepEqual(result, { unrelated: "takeover", resumed: "working", replacement: "takeover", late: "takeover" });
await mkdir(".openbot-build/sidebar-wait-owner", { recursive: true });
await writeFile(".openbot-build/sidebar-wait-owner/report.json", JSON.stringify(result));
