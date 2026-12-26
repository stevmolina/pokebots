// What main sends to an overlay of the screen picker: the rectangles to draw.

import {
  isAvatarColor,
  QUICK_CHAT_LIMITS,
  type ScreenPickerRect,
  type ScreenPickerView,
} from "@pokebots/contracts/ipc";
import { isDynamicRecord, isNumber, isString } from "@pokebots/contracts/runtime-values";

export function decodeScreenPickerView(value: unknown): ScreenPickerView {
  if (isDynamicRecord(value) && Array.isArray(value.picks) && value.picks.length <= QUICK_CHAT_LIMITS.picks) {
    const { color, picks } = value;
    if (color === null || isAvatarColor(color)) {
      return { hover: value.hover === null ? null : decodeHover(value.hover), picks: picks.map(decodePick), color };
    }
  }
  throw invalid();
}

/** For `getView`: null when main no longer has the overlay. */
export function decodeOptionalScreenPickerView(value: unknown): ScreenPickerView | null {
  return value === null ? null : decodeScreenPickerView(value);
}

function decodeHover(value: unknown): NonNullable<ScreenPickerView["hover"]> {
  if (!isDynamicRecord(value) || !isString(value.label) || value.label.length > QUICK_CHAT_LIMITS.appName)
    throw invalid();
  return { rect: decodeRect(value.rect), label: value.label };
}

function decodePick(value: unknown): ScreenPickerView["picks"][number] {
  if (!isDynamicRecord(value) || !isString(value.id)) throw invalid();
  return { id: value.id, rect: decodeRect(value.rect) };
}

function decodeRect(value: unknown): ScreenPickerRect {
  if (!isDynamicRecord(value)) throw invalid();
  const { x, y, width, height } = value;
  if (!isNumber(x) || !isNumber(y) || !isNumber(width) || !isNumber(height)) throw invalid();
  // `isNumber` also takes NaN.
  if (![x, y, width, height].every(Number.isFinite) || width < 0 || height < 0) throw invalid();
  return { x, y, width, height };
}

function invalid(): Error {
  return new Error("Invalid screen picker view.");
}
