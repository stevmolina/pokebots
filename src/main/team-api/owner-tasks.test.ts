import { IncomingMessage } from "node:http";
import { Socket } from "node:net";
import { describe, expect, it } from "vitest";
import { isOwnerThread, newThreadId } from "../../backend/agent-threads/owner-thread";
import { reownStoredBrowserTab } from "../../backend/browser-state";
import { withoutSettledThreads, withoutThreads } from "../shared-room-events";
import { refuseThreads } from "./request-helpers";
import { hiddenTabTest } from "./route-browser";

const own = newThreadId(true);
const other = newThreadId(false);

describe("threads for the owner only", () => {
  it("marks the id", () => {
    expect([own, other, "openbot-thread-agent-1"].map(isOwnerThread)).toEqual([true, false, false]);
  });

  it("hides the browser tabs of such a thread from other members", () => {
    const tab = (ownerThreadId: string | null) => ({ ownerThreadId, ownerAgentId: "agent-1" });
    const owners = new Map([
      ["secret", tab(own)],
      ["shown", tab(other)],
      ["plain", tab(null)],
    ]);
    const browser = { isPrivate: () => false, listTabs: () => [] };
    const hidden = (role: "owner" | "admin" | "member") =>
      ["secret", "shown", "plain", "unknown"].filter(
        hiddenTabTest(browser, role, () => new Set<string>(), owners, isOwnerThread),
      );
    expect(hidden("member")).toEqual(["secret"]);
    expect(hidden("admin")).toEqual(["secret"]);
    expect(hidden("owner")).toEqual([]);
  });

  it("keeps a tab in its thread after a restart", () => {
    const agents = [{ id: "agent-1", threadId: "openbot-thread-agent-1" }];
    const restored = (ownerThreadId: string) =>
      reownStoredBrowserTab({ id: "tab", url: "https://example.com", ownerThreadId, ownerAgentId: "agent-1" }, agents)
        .ownerThreadId;
    expect(restored(own)).toBe(own);
    expect(restored(other)).toBe("openbot-thread-agent-1");
  });

  it("leaves them out of the runtime snapshot", () => {
    const empty = {
      agents: [],
      work: [],
      latestMessages: [],
      failedTurns: [],
      attentionComplete: true,
      activeTurns: [],
      pendingPrompts: [],
      pendingApprovals: [],
      pendingBrowserTakeovers: [],
    };
    const usage = { usedTokens: 1, windowTokens: 2, autoCompactAt: null, nativeManaged: false };
    const snapshot = withoutThreads(
      {
        ...empty,
        threadContextStates: [own, other].map((threadId) => ({
          agentId: "agent-1",
          threadId,
          usage,
          compaction: null,
        })),
        backgroundWork: [own, other, null].map((taskId) => ({ agentId: "agent-1", taskId, since: 0 })),
      },
      isOwnerThread,
    );
    expect(snapshot.threadContextStates?.map(({ threadId }) => threadId)).toEqual([other]);
    expect(snapshot.backgroundWork?.map(({ taskId }) => taskId)).toEqual([other, null]);
  });

  it("leaves them out of the sidebar places", () => {
    const places = [own, other].map((threadId) => ({ agentId: "agent-1", threadId }));
    expect(withoutSettledThreads({ threads: places }, isOwnerThread).threads).toEqual([places[1]]);
  });

  it("refuses a request that names one in any value of a repeated key", () => {
    const refuse = (query: string) => () =>
      refuseThreads(new IncomingMessage(new Socket()), new URL(`http://host/?${query}`), isOwnerThread);
    expect(refuse(`taskId=${own}&taskId=x`)).toThrow();
    expect(refuse(`taskId=x&taskId=${own}`)).toThrow();
    expect(refuse(`taskId=${other}`)).not.toThrow();
  });
});
