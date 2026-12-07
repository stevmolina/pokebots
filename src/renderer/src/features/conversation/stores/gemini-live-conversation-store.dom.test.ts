import { createRoot } from "solid-js";
import { afterEach, expect, it, vi } from "vitest";
import { createGeminiLiveConversation } from "./gemini-live-conversation-store";

afterEach(() => vi.unstubAllGlobals());

it("streams conversation, dispatches one contextual task and reads the result on completion", async () => {
  const receive = vi.fn<(value: unknown) => void>();
  const send = vi.fn<(value: string) => void>();
  const startAudio = vi.fn();
  const stopAudio = vi.fn();
  const stopEvents = vi.fn();
  let notifyCompletion: (() => void) | undefined;
  let result: string | null = null;
  const reply = vi.fn(async () => result);
  const ask = vi.fn(async () => "delivery");
  const ready = Promise.withResolvers<void>();
  interface PlayedNode {
    connect(): void;
    disconnect(): void;
    stop: typeof stopAudio;
    start: typeof startAudio;
    onended?: () => void;
  }
  const nodes: PlayedNode[] = [];
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } });
  vi.stubGlobal(
    "AudioWorkletNode",
    class {
      port = {};
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "AudioContext",
    class {
      currentTime = 0;
      audioWorklet = { addModule: async () => {} };
      async resume() {}
      async close() {}
      createMediaStreamSource() {
        return { connect() {} };
      }
      createBuffer() {
        return { duration: 0.1, getChannelData: () => new Float32Array(2) };
      }
      createBufferSource() {
        const node: PlayedNode = { connect() {}, disconnect() {}, stop: stopAudio, start: startAudio };
        nodes.push(node);
        return node;
      }
    },
  );
  vi.stubGlobal(
    "WebSocket",
    class {
      constructor() {
        receive.mockImplementation((value) => this.onmessage?.({ data: JSON.stringify(value) }));
        ready.resolve();
      }
      static OPEN = 1;
      readyState = 1;
      send = send;
      onmessage?: (event: { data: string }) => void;
      close() {}
    },
  );

  const dispose = createRoot((dispose) => {
    createGeminiLiveConversation(
      {
        token: async () => ({ token: "test", taskSetup: true }),
        ask,
        reply,
        onReplyReady: (_target, listener) => {
          notifyCompletion = listener;
          return stopEvents;
        },
      },
      { agentId: "agent", taskId: "thread" },
    );
    return dispose;
  });
  try {
    await ready.promise;
    receive({ setupComplete: {} });
    receive({ toolCall: { functionCalls: [{ id: "call", name: "ask_agent", args: { request: "Hola" } }] } });
    receive({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm", data: "AAAAAA==" } }] } } });
    expect(startAudio).toHaveBeenCalledOnce();
    receive({ serverContent: { turnComplete: true } });
    expect(ask).not.toHaveBeenCalled();
    receive({ serverContent: { interrupted: true } });
    expect(stopAudio).toHaveBeenCalledOnce();

    const call = (id: string, request: string) => ({ id, name: "ask_agent", args: { request } });
    const dispatch = (...calls: ReturnType<typeof call>[]) => receive({ toolCall: { functionCalls: calls } });
    const task = call("task", "Busca el estado del proyecto Diamante. Acordamos usar el informe de noviembre.");
    dispatch(task, call("duplicate", task.args.request));
    receive({ serverContent: { turnComplete: true } });
    expect(ask).toHaveBeenCalledExactlyOnceWith({ agentId: "agent", taskId: "thread" }, task.args.request);
    await vi.waitFor(() => expect(reply).toHaveBeenCalledOnce());

    receive({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm", data: "AAAAAA==" } }] } } });
    expect(startAudio).toHaveBeenCalledTimes(2);
    receive({ serverContent: { turnComplete: true } });
    // The reply finishes playing, so a result can go to Gemini.
    nodes.at(-1)?.onended?.();
    result = "El informe de noviembre está listo.";
    notifyCompletion?.();
    await vi.waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        JSON.stringify({
          toolResponse: {
            functionResponses: [{ id: "task", name: "ask_agent", response: { result }, scheduling: "WHEN_IDLE" }],
          },
        }),
      ),
    );
    const updates = send.mock.calls.length;
    notifyCompletion?.();
    dispatch(task);
    receive({ serverContent: { turnComplete: true } });
    expect(ask).toHaveBeenCalledOnce();
    expect(send.mock.calls).toHaveLength(updates);
  } finally {
    dispose();
  }
  expect(stopEvents).toHaveBeenCalledOnce();
});
