import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/screenPicker";

export const messages = {
  "screenPicker.screen": "화면",
  "screenPicker.areaSize": "{width} × {height}",
} as const satisfies PartialTranslation<typeof source>;
