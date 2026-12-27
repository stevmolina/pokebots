// @vitest-environment node

import type { ScreenPickerInput, ScreenPickerView } from "@pokebots/contracts/ipc";
import { Effect } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screenPickerIpcHandlers } from "./screen-picker-handlers";

// Same reason as define-ipc-group.test.ts: electron cannot be imported outside an Electron process, so
// registrations are captured.
const { registrations } = vi.hoisted(() => ({
  registrations: new Map<string, (event: unknown, payload?: unknown) => unknown>(),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle(channel: string, listener: (event: unknown, payload?: unknown) => unknown) {
      registrations.set(channel, listener);
    },
  },
}));

const OVERLAY_ID = 2;
const OTHER_ID = 3;
const VIEW: ScreenPickerView = { hover: null, picks: [], color: null };

function register() {
  const inputs: Array<[number, ScreenPickerInput]> = [];
  const { screenPicker } = screenPickerIpcHandlers({
    screenPicker: {
      overlayRendererIds: new Set([OVERLAY_ID]),
      viewOf: () => VIEW,
      input: (rendererId, input) =>
        Effect.sync(() => {
          inputs.push([rendererId, input]);
        }),
    },
  });
  for (const [name, bind] of Object.entries(screenPicker)) bind(name);
  const call = (name: string, senderId: number, payload?: unknown, url = "openbot-app://app/helper.html") => {
    const listener = registrations.get(name);
    if (!listener) throw new Error(`No handler for ${name}.`);
    return listener({ senderFrame: { url }, sender: { id: senderId } }, payload);
  };
  return { inputs, call };
}

beforeEach(() => registrations.clear());

describe("screen picker handlers", () => {
  it("takes the input of an overlay", async () => {
    const { inputs, call } = register();
    const region: ScreenPickerInput = { type: "region", rect: { x: 1, y: 2, width: 30, height: 40 } };
    await call("input", OVERLAY_ID, { type: "move", x: -4, y: 7.5 });
    await call("input", OVERLAY_ID, region);
    await call("input", OVERLAY_ID, { type: "cancel" });
    expect(inputs).toEqual([
      [OVERLAY_ID, { type: "move", x: -4, y: 7.5 }],
      [OVERLAY_ID, region],
      [OVERLAY_ID, { type: "cancel" }],
    ]);
  });

  it("rejects every other window before it reads the payload", async () => {
    const { inputs, call } = register();
    // The payload is malformed too: the answer must be the sender, not the payload.
    await expect(async () => call("input", OTHER_ID, { type: "pick" })).rejects.toThrow(/outside its overlay windows/u);
    await expect(async () => call("getView", OTHER_ID)).rejects.toThrow(/outside its overlay windows/u);
    await expect(async () => call("getView", OVERLAY_ID, undefined, "https://example.com/")).rejects.toThrow();
    expect(inputs).toEqual([]);
  });

  it("rejects input that is not in the contract", async () => {
    const { inputs, call } = register();
    for (const payload of [
      null,
      { type: "start" },
      { type: "pick", x: 1 },
      { type: "move", x: Number.NaN, y: 0 },
      { type: "move", x: "1", y: 0 },
      { type: "region", rect: { x: 0, y: 0, width: 0, height: 10 } },
      { type: "region", rect: { x: 0, y: 0, width: Number.POSITIVE_INFINITY, height: 10 } },
    ]) {
      await expect(async () => call("input", OVERLAY_ID, payload)).rejects.toThrow("Screen picker input is invalid.");
    }
    expect(inputs).toEqual([]);
  });

  it("gives an overlay its view", async () => {
    expect(await register().call("getView", OVERLAY_ID)).toEqual(VIEW);
  });
});
