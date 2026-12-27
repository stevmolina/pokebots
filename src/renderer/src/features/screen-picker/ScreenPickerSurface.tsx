import type { ScreenPickerRect, ScreenPickerView } from "@pokebots/contracts/ipc";
import { Check } from "@pokebots/ui/icons";
import { useText } from "@pokebots/ui/text";
import { createSignal, For, onSettled, Show } from "solid-js";
import { followPointer } from "./screen-picker-pointer";
import { screenPickerPort } from "./screen-picker-port";

const EMPTY_VIEW: ScreenPickerView = { hover: null, picks: [], color: null };
/** A page that draws no frames must not hold a region back. */
const FRAMES_TIMEOUT_MS = 100;
/** The height of a label and its gap. Below this the label goes inside its outline. */
const LABEL_ROOM = 30;

/**
 * An overlay of the screen picker. It covers one display and shows only outlines: the item under the
 * pointer, the picks, and the region that the user drags. Main decides what is under the pointer.
 */
export function ScreenPickerSurface() {
  const { t, format } = useText();
  const [view, setView] = createSignal<ScreenPickerView>(EMPTY_VIEW);
  const [drag, setDrag] = createSignal<ScreenPickerRect | null>(null);
  // While main reads a region from the screen, no outline may be on it.
  const [reading, setReading] = createSignal(false);

  const pickRegion = async (rect: ScreenPickerRect) => {
    setReading(true);
    await twoFrames();
    await screenPickerPort()
      .screenPicker.input({ type: "region", rect })
      .catch(() => undefined);
    setReading(false);
  };

  onSettled(() => {
    const port = screenPickerPort().screenPicker;
    let published = false;
    const stopView = port.onView((next) => {
      published = true;
      setView(next);
    });
    void port.getView().then((current) => {
      if (current && !published) setView(current);
    });
    const stopPointer = followPointer({
      // Main refuses the input of an overlay that it has just closed.
      send: (input) => void port.input(input).catch(() => undefined),
      onDrag: setDrag,
      onRegion: (rect) => void pickRegion(rect),
    });
    return () => {
      stopView();
      stopPointer();
    };
  });

  const color = () => view().color;
  return (
    <div class="screen-picker" style={color() ? { "--screen-picker-color": color() ?? "" } : {}} aria-hidden="true">
      <Show when={!reading()}>
        <For each={view().picks} keyed={(pick) => pick.id}>
          {(pick) => (
            <div class="screen-picker-outline screen-picker-picked" style={placement(pick().rect)}>
              <span class="screen-picker-check">
                <Check />
              </span>
            </div>
          )}
        </For>
        <Show when={drag() === null && view().hover}>
          {(hover) => (
            <div class="screen-picker-outline screen-picker-hover" style={placement(hover().rect)}>
              <Show when={hover().label}>
                <span class="screen-picker-label" data-inside={hover().rect.y < LABEL_ROOM ? "" : undefined}>
                  {hover().label}
                </span>
              </Show>
            </div>
          )}
        </Show>
        <Show when={drag()}>
          {(rect) => (
            <div class="screen-picker-outline" style={placement(rect())}>
              <span class="screen-picker-label" data-inside={rect().y < LABEL_ROOM ? "" : undefined}>
                {t("screenPicker.areaSize", {
                  width: format.number(Math.round(rect().width)),
                  height: format.number(Math.round(rect().height)),
                })}
              </span>
            </div>
          )}
        </Show>
      </Show>
    </div>
  );
}

function placement(rect: ScreenPickerRect) {
  return {
    left: `${rect.x}px`,
    top: `${rect.y}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  };
}

/** The first frame draws the change, and the second starts after it is on the screen. */
function twoFrames(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, FRAMES_TIMEOUT_MS);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve();
      }),
    );
  });
}
