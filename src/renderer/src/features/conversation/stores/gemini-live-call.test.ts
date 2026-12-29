import { createGeminiLiveCall } from "@pokebots/team-client/gemini-live-call";
import { afterEach, expect, it, vi } from "vitest";

const speech = Int16Array.from({ length: 320 }, (_, i) => Math.round(5000 * Math.sin((i * Math.PI) / 40)));
const quiet = new Int16Array(320);
const echo = speech.map((sample) => sample / 4);
const click = new Int16Array(320);
click[0] = 14_000;

type TestServerContent =
  | { modelTurn: { parts: { inlineData: { mimeType: string; data: string } }[] } }
  | { interrupted: true }
  | { turnComplete: true };
type TestServerMessage = { setupComplete: true } | { serverContent: TestServerContent };

let close: (() => void) | undefined;

afterEach(() => {
  close?.();
  close = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function connect(fullDuplex = true) {
  vi.useFakeTimers();
  const send = vi.fn<(value: string) => void>();
  const play = vi.fn<(data: string) => void>();
  const stop = vi.fn();
  const onMark = vi.fn();
  let receive: (message: TestServerMessage) => void = () => {
    throw new Error("The call has no socket.");
  };
  vi.stubGlobal(
    "WebSocket",
    class {
      static OPEN = 1;
      readyState = 1;
      send = send;
      onmessage?: (event: { data: string }) => void;
      close() {}

      constructor() {
        receive = (message) => this.onmessage?.({ data: JSON.stringify(message) });
      }
    },
  );
  const call = createGeminiLiveCall({
    port: { token: async () => ({ token: "test" }), ask: vi.fn(), reply: vi.fn() },
    target: { agentId: "test" },
    audio: { play, stop },
    fullDuplex,
    disconnectedMessage: () => "closed",
    onPhase: vi.fn(),
    onMetrics: vi.fn(),
    onMark,
    onFail: vi.fn(),
  });
  close = call.close;
  await call.connect();
  receive({ setupComplete: true });

  function content(value: TestServerContent): void {
    receive({ serverContent: value });
  }

  function output(data: string): void {
    content({ modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data } }] } });
  }

  function frame(samples: Int16Array): boolean {
    vi.advanceTimersByTime(20);
    return call.hear(samples, Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength).toString("base64"));
  }

  return { call, content, output, frame, send, play, stop, onMark };
}

it.each(["interrupted", "turnComplete"])("cuts the queue locally and drops stale audio until %s", async (boundary) => {
  const { content, output, frame, send, play, stop, onMark } = await connect();
  output("AAAA");
  output("AQAA");
  for (let i = 0; i < 3; i++) expect(frame(speech)).toBe(true);
  frame(quiet);
  frame(quiet);
  for (let i = 0; i < 2; i++) expect(frame(speech)).toBe(true);
  expect(stop).not.toHaveBeenCalled();

  expect(frame(speech)).toBe(true);
  expect(stop).toHaveBeenCalledOnce();
  expect(onMark).toHaveBeenCalledWith("bargeInStop", 140);
  expect(send).toHaveBeenCalledTimes(8);

  output("AgAA");
  expect(play.mock.calls).toEqual([["AAAA"], ["AQAA"]]);
  content(boundary === "interrupted" ? { interrupted: true } : { turnComplete: true });
  expect(stop).toHaveBeenCalledOnce();
  output("AwAA");
  expect(play).toHaveBeenLastCalledWith("AwAA");
});

it("cuts queued audio after Gemini finished its turn and plays the next reply", async () => {
  const { content, output, frame, play, stop } = await connect();
  output("AAAA");
  content({ turnComplete: true });

  for (let i = 0; i < 6; i++) frame(speech);
  expect(stop).toHaveBeenCalledOnce();
  output("AQAA");
  expect(play.mock.calls).toEqual([["AAAA"], ["AQAA"]]);
});

it("keeps playback through quiet echo, clicks and separated bursts", async () => {
  const { output, frame, play, stop } = await connect();
  output("AAAA");
  for (let i = 0; i < 8; i++) frame(echo);
  for (let i = 0; i < 8; i++) frame(click);
  for (let burst = 0; burst < 2; burst++) {
    for (let i = 0; i < 4; i++) frame(speech);
    for (let i = 0; i < 3; i++) frame(quiet);
  }
  output("AQAA");
  expect(stop).not.toHaveBeenCalled();
  expect(play).toHaveBeenCalledTimes(2);
});

it("keeps half duplex quiet during playback and the echo tail, and still allows tap to stop", async () => {
  const { call, content, output, frame, send, play, stop } = await connect(false);
  vi.advanceTimersByTime(500);
  output("AAAA");
  for (let i = 0; i < 8; i++) expect(frame(speech)).toBe(false);
  expect(send).not.toHaveBeenCalled();
  expect(stop).not.toHaveBeenCalled();

  call.interrupt();
  expect(stop).toHaveBeenCalledOnce();
  output("AQAA");
  expect(play).toHaveBeenCalledExactlyOnceWith("AAAA");
  content({ turnComplete: true });
  expect(frame(speech)).toBe(false);
  vi.advanceTimersByTime(300);
  expect(frame(speech)).toBe(true);
  expect(send).toHaveBeenCalledOnce();
});
