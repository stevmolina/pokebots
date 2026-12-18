import type {
  AgentStatus,
  ClientAgentModelOption,
  ClientAgentSummary,
  ConversationReadState,
} from "@pokebots/contracts/ipc";
import { describe, expect, it, vi } from "vitest";
import { STORY_AGENT_STATUS, STORY_AGENT_SUMMARIES, STORY_MODELS } from "../../preview/fixtures";
import { readRemoteWorkspaceFrame, saveRemoteWorkspaceFrame } from "./remote-workspace-frame";
import { loadServerWorkspaceReads } from "./server-workspace-load";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    length: 0,
    key: () => null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
}

const SAMPLE_STATUS: AgentStatus = STORY_AGENT_STATUS;
const SAMPLE_AGENTS: ClientAgentSummary[] = STORY_AGENT_SUMMARIES.slice(0, 2);
const SAMPLE_MODELS: ClientAgentModelOption[] = STORY_MODELS.slice(0, 2);
const SAMPLE_READS: Record<string, ConversationReadState> = {
  chief: { unreadCount: 1, firstUnreadMessageId: "m-1", throughMessageId: "m-0" },
};

describe("loadServerWorkspaceReads", () => {
  it("resolves workspace and renders agents immediately while listModels is still pending, then applies late models", async () => {
    const modelsDeferred = deferred<ClientAgentModelOption[]>();
    const onWorkspaceReady = vi.fn();
    const onModelsReady = vi.fn();

    await loadServerWorkspaceReads({
      isCurrent: () => true,
      getStatus: async () => SAMPLE_STATUS,
      listModels: () => modelsDeferred.promise,
      listAgents: async () => SAMPLE_AGENTS,
      listConversationReads: async () => SAMPLE_READS,
      onWorkspaceReady,
      onModelsReady,
    });

    expect(onWorkspaceReady).toHaveBeenCalledTimes(1);
    expect(onWorkspaceReady).toHaveBeenCalledWith(
      expect.objectContaining({
        status: SAMPLE_STATUS,
        agents: SAMPLE_AGENTS,
        reads: SAMPLE_READS,
        models: null,
      }),
    );
    expect(onModelsReady).not.toHaveBeenCalled();

    modelsDeferred.resolve(SAMPLE_MODELS);
    await Promise.resolve();
    await Promise.resolve();

    expect(onModelsReady).toHaveBeenCalledTimes(1);
    expect(onModelsReady).toHaveBeenCalledWith(SAMPLE_MODELS, SAMPLE_AGENTS);
  });

  it("ignores stale listModels results after a server switch or reconnect", async () => {
    let current = true;
    const modelsDeferred = deferred<ClientAgentModelOption[]>();
    const onWorkspaceReady = vi.fn();
    const onModelsReady = vi.fn();

    await loadServerWorkspaceReads({
      isCurrent: () => current,
      getStatus: async () => SAMPLE_STATUS,
      listModels: () => modelsDeferred.promise,
      listAgents: async () => SAMPLE_AGENTS,
      listConversationReads: async () => SAMPLE_READS,
      onWorkspaceReady,
      onModelsReady,
    });

    expect(onWorkspaceReady).toHaveBeenCalledTimes(1);
    current = false;
    modelsDeferred.resolve(SAMPLE_MODELS);
    await Promise.resolve();
    await Promise.resolve();

    expect(onModelsReady).not.toHaveBeenCalled();
  });

  it("passes already-resolved models to onWorkspaceReady when listModels finishes before agents", async () => {
    const agentsDeferred = deferred<ClientAgentSummary[]>();
    const onWorkspaceReady = vi.fn();
    const onModelsReady = vi.fn();

    const loading = loadServerWorkspaceReads({
      isCurrent: () => true,
      getStatus: async () => SAMPLE_STATUS,
      listModels: async () => SAMPLE_MODELS,
      listAgents: () => agentsDeferred.promise,
      listConversationReads: async () => SAMPLE_READS,
      onWorkspaceReady,
      onModelsReady,
    });

    await Promise.resolve();
    expect(onModelsReady).toHaveBeenCalledTimes(1);
    expect(onModelsReady).toHaveBeenCalledWith(SAMPLE_MODELS, null);
    expect(onWorkspaceReady).not.toHaveBeenCalled();

    agentsDeferred.resolve(SAMPLE_AGENTS);
    await loading;

    expect(onWorkspaceReady).toHaveBeenCalledTimes(1);
    expect(onWorkspaceReady).toHaveBeenCalledWith(
      expect.objectContaining({
        agents: SAMPLE_AGENTS,
        models: SAMPLE_MODELS,
      }),
    );
  });

  it("handles listModels rejection cleanly without breaking workspace loading", async () => {
    const modelsDeferred = deferred<ClientAgentModelOption[]>();
    const onWorkspaceReady = vi.fn();
    const onModelsReady = vi.fn();
    const onModelsError = vi.fn();

    await loadServerWorkspaceReads({
      isCurrent: () => true,
      getStatus: async () => SAMPLE_STATUS,
      listModels: () => modelsDeferred.promise,
      listAgents: async () => SAMPLE_AGENTS,
      listConversationReads: async () => SAMPLE_READS,
      onWorkspaceReady,
      onModelsReady,
      onModelsError,
    });

    expect(onWorkspaceReady).toHaveBeenCalledTimes(1);

    const failure = new Error("provider CLI timeout");
    modelsDeferred.reject(failure);
    await Promise.resolve();
    await Promise.resolve();

    expect(onModelsReady).not.toHaveBeenCalled();
    expect(onModelsError).toHaveBeenCalledWith(failure);
  });

  it("preserves cached remote frame models while listModels is pending and updates them when ready", () => {
    const storage = memoryStorage();
    const cachedModel = SAMPLE_MODELS[0];
    if (!cachedModel) throw new Error("Expected a sample model");
    saveRemoteWorkspaceFrame("acct-1", "srv-1", { agents: SAMPLE_AGENTS, models: [cachedModel] }, storage);

    // Agent list arrives first while listModels is still pending: cached models remain intact.
    saveRemoteWorkspaceFrame("acct-1", "srv-1", { agents: SAMPLE_AGENTS }, storage);
    expect(readRemoteWorkspaceFrame("acct-1", "srv-1", storage)?.models).toEqual([cachedModel]);

    // Fresh listModels resolves later and updates the saved frame.
    saveRemoteWorkspaceFrame("acct-1", "srv-1", { agents: SAMPLE_AGENTS, models: SAMPLE_MODELS }, storage);
    expect(readRemoteWorkspaceFrame("acct-1", "srv-1", storage)?.models).toEqual(SAMPLE_MODELS);
  });
});
