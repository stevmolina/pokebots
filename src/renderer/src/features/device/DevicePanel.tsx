import type { DeviceSummary, DeviceViewEvent, DeviceViewInput } from "@pokebots/contracts/ipc";
import { DEVICE_VIEW_KEYS, type DeviceViewKey } from "@pokebots/contracts/team-protocol/device-view-v1";
import {
  Button,
  RefreshCw,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Smartphone,
  Spinner,
  X,
} from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createStore, onSettled, Show } from "solid-js";
import type { DeviceCalls } from "./device-port";

type Phase = "loading" | "ready" | "unavailable" | "failed";

interface DeviceState {
  phase: Phase;
  devices: DeviceSummary[];
  selectedId: string | null;
  /** True from the start of a view to its first frame. */
  connecting: boolean;
  /** Why the list or the view failed or stopped. */
  error: string | null;
  /** True once a frame is on the canvas. */
  showing: boolean;
  width: number;
  height: number;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isNamedKey(key: string): key is DeviceViewKey {
  return DEVICE_VIEW_KEYS.some((name) => name === key);
}

/**
 * Chat > Device: the live screen of a device that the server runs, such as a booted iOS simulator
 * or a Limrun cloud iPhone.
 * A press, a drag and a release on the screen are touches; typed text and the named keys go to the
 * device. Only one view is open at a time, and closing the pane stops it.
 */
export default function DevicePanel(props: {
  serverId: string;
  calls: DeviceCalls;
  /** The device to show first, such as the one that the device picker chose. */
  initialDeviceId?: string | undefined;
  onClose: () => void;
}) {
  const { t, sourceText } = useText();
  const [state, setState] = createStore<DeviceState>({
    phase: "loading",
    devices: [],
    selectedId: null,
    connecting: false,
    error: null,
    showing: false,
    width: 0,
    height: 0,
  });
  let screen: HTMLCanvasElement | undefined;
  /** A frame is decoding. Frames that come meanwhile are dropped, except the newest. */
  let decoding = false;
  let waiting: Uint8Array | null = null;
  let pressed = false;
  let pendingMove: { x: number; y: number } | null = null;
  let moveFrame = 0;
  let disposed = false;

  const selected = () => state.devices.find((device) => device.id === state.selectedId);
  /** A cloud phone name is English from the host. A simulator name is already the name the user sees. */
  const deviceName = (name: string | undefined) => (name ? sourceText(name) : t("conversation.sidePanel.pane.device"));

  // The page policy has no `blob:` image source, so a frame is decoded and drawn on a canvas.
  const showFrame = async (image: Uint8Array) => {
    if (decoding) {
      waiting = image;
      return;
    }
    decoding = true;
    try {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(image)], { type: "image/jpeg" }));
      const canvas = screen;
      if (!disposed && canvas) {
        if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
        if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
        if (!state.showing || state.connecting)
          setState((draft) => {
            draft.showing = true;
            draft.connecting = false;
          });
      }
      bitmap.close();
    } catch {
      // A frame that does not decode is skipped: the next one replaces it.
    } finally {
      decoding = false;
      const next = waiting;
      waiting = null;
      if (next && !disposed) void showFrame(next);
    }
  };

  const onEvent = (event: DeviceViewEvent) => {
    if (disposed || event.deviceId !== state.selectedId) return;
    if (event.type === "frame") void showFrame(event.image);
    else if (event.type === "config")
      setState((draft) => {
        draft.width = event.width;
        draft.height = event.height;
      });
    else
      setState((draft) => {
        draft.connecting = false;
        draft.error = event.reason;
      });
  };

  async function start(deviceId: string) {
    setState((draft) => {
      draft.selectedId = deviceId;
      draft.connecting = true;
      draft.error = null;
    });
    try {
      await props.calls.startView(props.serverId, deviceId);
    } catch (error) {
      if (disposed || state.selectedId !== deviceId) return;
      setState((draft) => {
        draft.connecting = false;
        draft.error = errorText(error);
      });
    }
  }

  async function load() {
    setState((draft) => {
      draft.phase = "loading";
      draft.error = null;
    });
    try {
      const result = await props.calls.list(props.serverId);
      if (disposed) return;
      const keep = result.devices.find((device) => device.id === state.selectedId);
      const next = keep ?? result.devices.find((device) => device.id === props.initialDeviceId) ?? result.devices[0];
      setState((draft) => {
        draft.phase = result.available ? "ready" : "unavailable";
        draft.devices = result.devices;
      });
      if (result.available && next) await start(next.id);
    } catch (error) {
      if (disposed) return;
      setState((draft) => {
        draft.phase = "failed";
        draft.error = errorText(error);
      });
    }
  }

  onSettled(() => {
    const unsubscribe = props.calls.onViewEvent(onEvent);
    void load();
    return () => {
      disposed = true;
      unsubscribe();
      cancelAnimationFrame(moveFrame);
      void props.calls.stopView().catch(() => undefined);
    };
  });

  const send = (input: DeviceViewInput) => void props.calls.sendInput(input).catch(() => undefined);

  /** The point as fractions of the screen, from 0 to 1. */
  const point = (event: PointerEvent) => {
    const rect = screen?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    };
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const at = point(event);
    if (!at) return;
    event.preventDefault();
    screen?.focus();
    screen?.setPointerCapture(event.pointerId);
    pressed = true;
    send({ type: "touch", phase: "begin", ...at });
  };
  // One move per animation frame: a drag does not send more touches than the screen can show.
  const onPointerMove = (event: PointerEvent) => {
    if (!pressed) return;
    pendingMove = point(event);
    if (moveFrame) return;
    moveFrame = requestAnimationFrame(() => {
      moveFrame = 0;
      if (pressed && pendingMove) send({ type: "touch", phase: "move", ...pendingMove });
    });
  };
  const onPointerUp = (event: PointerEvent) => {
    if (!pressed) return;
    pressed = false;
    const at = point(event) ?? pendingMove;
    pendingMove = null;
    if (at) send({ type: "touch", phase: "end", ...at });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (isNamedKey(event.key)) {
      event.preventDefault();
      send({ type: "key", key: event.key });
    } else if (event.key.length === 1) {
      event.preventDefault();
      send({ type: "text", text: event.key });
    }
  };
  const onPaste = (event: ClipboardEvent) => {
    const text = event.clipboardData?.getData("text/plain");
    if (!text) return;
    event.preventDefault();
    send({ type: "text", text: text.slice(0, 2_000) });
  };

  return (
    <aside class="browser-panel device-panel" aria-label={t("conversation.sidePanel.pane.device")}>
      <header class="file-preview-header device-panel-header">
        <Smartphone class="file-preview-file-icon side-panel-pane-title" aria-hidden="true" />
        <Show
          when={state.devices.length > 1}
          fallback={<h2 class="side-panel-pane-title">{deviceName(selected()?.name)}</h2>}
        >
          <Select<string>
            options={state.devices.map((device) => device.id)}
            value={state.selectedId ?? null}
            onChange={(value) => {
              if (value && value !== state.selectedId) void start(value);
            }}
            itemComponent={(itemProps) => (
              <SelectItem item={itemProps.item}>
                {deviceName(state.devices.find((device) => device.id === itemProps.item.rawValue)?.name)}
              </SelectItem>
            )}
          >
            <SelectTrigger size="sm" class="device-panel-picker" aria-label={t("conversation.device.picker")}>
              <SelectValue<string>>
                {(selection) =>
                  deviceName(state.devices.find((device) => device.id === selection.selectedOption())?.name)
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent />
          </Select>
        </Show>
        <Show when={selected()?.osVersion}>{(version) => <span class="device-panel-os">{version()}</span>}</Show>
        <Button
          variant="ghost"
          type="button"
          class="browser-toolbar-button"
          aria-label={t("conversation.device.refresh")}
          onClick={() => void load()}
        >
          <RefreshCw class="browser-toolbar-icon" />
        </Button>
        <Button
          variant="ghost"
          type="button"
          class="browser-toolbar-button side-panel-pane-close"
          aria-label={t("conversation.sidePanel.closePane", { name: t("conversation.sidePanel.pane.device") })}
          data-cuelume-tap="close"
          onClick={() => props.onClose()}
        >
          <X class="browser-toolbar-icon" />
        </Button>
      </header>
      <div class="device-panel-body">
        <Show when={state.phase === "loading"}>
          <div class="device-panel-message" role="status">
            <Spinner />
            <p class="device-panel-message-body">{t("conversation.device.loading")}</p>
          </div>
        </Show>
        <Show when={state.phase === "unavailable"}>
          <div class="device-panel-message">
            <Smartphone class="device-panel-message-icon" aria-hidden="true" />
            <p class="device-panel-message-title">{t("conversation.device.unavailableTitle")}</p>
            <p class="device-panel-message-body">{t("conversation.device.unavailableBody")}</p>
          </div>
        </Show>
        <Show when={state.phase === "failed"}>
          <div class="device-panel-message" role="alert">
            <p class="device-panel-message-title">{t("conversation.device.failedTitle")}</p>
            <p class="device-panel-message-body">{state.error ? sourceText(state.error) : ""}</p>
            <Button type="button" size="sm" variant="secondary" onClick={() => void load()}>
              {t("conversation.device.retry")}
            </Button>
          </div>
        </Show>
        <Show when={state.phase === "ready" && state.devices.length === 0}>
          <div class="device-panel-message">
            <Smartphone class="device-panel-message-icon" aria-hidden="true" />
            <p class="device-panel-message-title">{t("conversation.device.emptyTitle")}</p>
            <p class="device-panel-message-body">{t("conversation.device.emptyBody")}</p>
            <Button type="button" size="sm" variant="secondary" onClick={() => void load()}>
              {t("conversation.device.refresh")}
            </Button>
          </div>
        </Show>
        <Show when={state.phase === "ready" && selected()}>
          {(device) => (
            <>
              <div class="device-panel-stage">
                <Show when={state.error && !state.connecting}>
                  <div class="device-panel-message" role="alert">
                    <p class="device-panel-message-title">{t("conversation.device.failedTitle")}</p>
                    <p class="device-panel-message-body">{state.error ? sourceText(state.error) : ""}</p>
                    <Button type="button" size="sm" variant="secondary" onClick={() => void start(device().id)}>
                      {t("conversation.device.retry")}
                    </Button>
                  </div>
                </Show>
                <Show when={state.connecting && !state.showing}>
                  <div class="device-panel-message" role="status">
                    <Spinner />
                    <p class="device-panel-message-body">
                      {t("conversation.device.connecting", { name: deviceName(device().name) })}
                    </p>
                  </div>
                </Show>
                {/* Always mounted while a device is selected, so the first frame has a canvas to land on. */}
                <canvas
                  ref={screen}
                  class="device-panel-screen"
                  role="img"
                  aria-label={t("conversation.device.screen", { name: deviceName(device().name) })}
                  hidden={!state.showing || Boolean(state.error)}
                  tabindex={0}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp}
                  onKeyDown={onKeyDown}
                  onPaste={onPaste}
                />
              </div>
              <div class="device-panel-actions">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={!state.showing || Boolean(state.error)}
                  onClick={() => send({ type: "button", button: "home" })}
                >
                  {t("conversation.device.home")}
                </Button>
              </div>
            </>
          )}
        </Show>
      </div>
    </aside>
  );
}
