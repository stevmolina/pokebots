// The overlays of the screen picker. They only draw rectangles and report the pointer. Quick Chat starts
// and stops the picker in main, so no page can.

import { runCauseEffect } from "../../backend/effect-boundary";
import { requireScreenPickerSender, type ScreenPickerController } from "../screen-picker/screen-picker-controller";
import { authorizedHandler, eventHandler, type IpcGroupHandlers } from "./define-ipc-group";
import { parseScreenPickerInput } from "./screen-picker-inputs";

export interface ScreenPickerIpcDependencies {
  screenPicker: Pick<ScreenPickerController, "overlayRendererIds" | "viewOf" | "input">;
}

export function screenPickerIpcHandlers({
  screenPicker,
}: ScreenPickerIpcDependencies): Pick<IpcGroupHandlers, "screenPicker"> {
  return {
    screenPicker: {
      input: authorizedHandler(
        (event) => requireScreenPickerSender(event.sender.id, screenPicker.overlayRendererIds),
        parseScreenPickerInput,
        (event, input) => runCauseEffect(screenPicker.input(event.sender.id, input)),
      ),
      getView: eventHandler((event) => {
        requireScreenPickerSender(event.sender.id, screenPicker.overlayRendererIds);
        return screenPicker.viewOf(event.sender.id);
      }),
    },
  };
}
