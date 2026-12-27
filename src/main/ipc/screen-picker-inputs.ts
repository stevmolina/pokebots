import type { ScreenPickerInput, ScreenPickerRect } from "@pokebots/contracts/ipc";
import { isObject } from "./validation";

/** Larger than any desktop, in px. */
const MAX_COORDINATE = 100_000;

export function parseScreenPickerInput(input: unknown): ScreenPickerInput {
  if (isObject(input)) {
    const { type, x, y, rect } = input;
    // A new object each time, so nothing else that a page sends goes on.
    if (type === "leave" || type === "cancel") return { type };
    if ((type === "move" || type === "pick") && isCoordinate(x) && isCoordinate(y)) return { type, x, y };
    if (type === "region" && isRect(rect)) {
      return { type, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } };
    }
  }
  throw new Error("Screen picker input is invalid.");
}

function isRect(value: unknown): value is ScreenPickerRect {
  return (
    isObject(value) &&
    isCoordinate(value.x) &&
    isCoordinate(value.y) &&
    isCoordinate(value.width) &&
    isCoordinate(value.height) &&
    value.width > 0 &&
    value.height > 0
  );
}

/** A captured pointer can leave its overlay, so a point can be below zero. */
function isCoordinate(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE;
}
