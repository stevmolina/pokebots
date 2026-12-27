// @vitest-environment node

import { QUICK_CHAT_LIMITS, type ScreenPickerView } from "@pokebots/contracts/ipc";
import { describe, expect, it } from "vitest";
import { decodeOptionalScreenPickerView, decodeScreenPickerView } from "./screen-picker-decoding";

const RECT = { x: -10, y: 4.5, width: 200, height: 80 };
const VIEW: ScreenPickerView = {
  hover: { rect: RECT, label: "Safari" },
  picks: [{ id: "pick-1", rect: RECT }],
  color: "#0f8ec7",
};

describe("screen picker decoding", () => {
  it("decodes a view", () => {
    expect(decodeScreenPickerView(VIEW)).toEqual(VIEW);
    expect(decodeScreenPickerView({ hover: null, picks: [], color: null })).toEqual({
      hover: null,
      picks: [],
      color: null,
    });
    expect(decodeOptionalScreenPickerView(null)).toBeNull();
    expect(decodeOptionalScreenPickerView(VIEW)).toEqual(VIEW);
  });

  it("does not give a page what the contract does not have", () => {
    const decoded = decodeScreenPickerView({
      ...VIEW,
      hover: { ...VIEW.hover, windowTitle: "Bank" },
      picks: [{ id: "pick-1", rect: RECT, selectedText: "secret" }],
    });
    expect(decoded).toEqual(VIEW);
  });

  it("rejects a malformed view", () => {
    for (const value of [
      null,
      {},
      { ...VIEW, color: "red" },
      { ...VIEW, hover: { rect: RECT } },
      { ...VIEW, hover: { rect: RECT, label: "a".repeat(QUICK_CHAT_LIMITS.appName + 1) } },
      { ...VIEW, hover: { rect: { ...RECT, x: Number.NaN }, label: "Safari" } },
      { ...VIEW, picks: [{ id: 1, rect: RECT }] },
      { ...VIEW, picks: [{ id: "pick-1", rect: { ...RECT, width: -1 } }] },
      { ...VIEW, picks: Array.from({ length: QUICK_CHAT_LIMITS.picks + 1 }, () => VIEW.picks[0]) },
    ]) {
      expect(() => decodeScreenPickerView(value)).toThrow("Invalid screen picker view.");
    }
  });
});
