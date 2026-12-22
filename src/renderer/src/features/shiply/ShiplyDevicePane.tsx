import type { ShiplyInputAction, ShiplySessionRef } from "@pokebots/contracts/team-protocol/shiply-v1";
import { createTeamRequestId } from "@pokebots/team-client/request-id";
import { Button, Skeleton, Smartphone, X } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createEffect, createSignal, Loading, lazy, onSettled, Show } from "solid-js";
import { ShiplyScreen } from "./ShiplyScreen";
import { sessionCost } from "./ShiplySessionCard";
import { keyAction, type Point, pointerAction, screenPoint, sessionRuns, wheelAction } from "./shiply-format";
import { createShiplyRead, createVisible } from "./shiply-hooks";
import type { ShiplyTarget } from "./shiply-target";

const ShiplyReplay = lazy(() => import("./ShiplyReplay"));

const BEAT_INTERVAL = 4_000;
/** The expanded view reads pictures faster than the card. */
const PANE_FRAME_INTERVAL = 300;
const WHEEL_PAUSE = 200;

/**
 * The expanded view of a Shiply session in the Device pane: the live screen, and control of it.
 * Control ends when the view closes or the window hides.
 */
export default function ShiplyDevicePane(props: {
  target: ShiplyTarget;
  session: ShiplySessionRef;
  takeControl: boolean;
  onClose: () => void;
}) {
  const { t, format, errorMessage } = useText();
  const calls = props.target.calls;
  const ref = { task: props.session.task, lease: props.session.lease };
  // `getRandomValues` works on a local HTTP client as well as over HTTPS.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = createTeamRequestId(() => bytes);
  const holder = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  const read = createShiplyRead(calls, () => calls.session(ref), false);
  const visibility = createVisible();
  const [holding, setHolding] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [problem, setProblem] = createSignal<string | undefined>(undefined);
  /** `holding` for the handlers, which run before a write shows. */
  let held = false;
  let beat = 0;
  let image: HTMLImageElement | undefined;
  let press: { at: Point; time: number } | null = null;
  let lastWheel = 0;
  let disposed = false;
  const session = () => read.value();

  const setHeld = (next: boolean) => {
    held = next;
    setHolding(next);
    window.clearInterval(beat);
    if (!next) return;
    beat = window.setInterval(() => {
      void calls.control({ ...ref, holder, op: "beat" }).then(
        (result) => {
          if (result.control !== "you" && !disposed) setHeld(false);
        },
        () => undefined,
      );
    }, BEAT_INTERVAL);
  };
  const resume = () => {
    if (!held) return;
    setHeld(false);
    void calls
      .control({ ...ref, holder, op: "resume" })
      .then(() => read.reload())
      .catch(() => undefined);
  };
  const take = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await calls.control({ ...ref, holder, op: "take" });
      if (disposed) {
        // The view closed while the answer was on its way: give the control back.
        if (result.control === "you") void calls.control({ ...ref, holder, op: "resume" }).catch(() => undefined);
        return;
      }
      if (result.control === "you") setHeld(true);
      else setProblem(t("shiply.control.taken"));
      await read.reload();
    } catch (error) {
      if (!disposed) setProblem(errorMessage(error, t("shiply.control.failed")));
    } finally {
      if (!disposed) setBusy(false);
    }
  };
  const stop = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      setHeld(false);
      read.accept((await calls.stop(ref)).session);
    } catch {
      setProblem(t("shiply.stop.failed"));
    } finally {
      if (!disposed) setBusy(false);
    }
  };

  onSettled(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") resume();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", resume);
    if (props.takeControl) void take();
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", resume);
      resume();
      disposed = true;
      window.clearInterval(beat);
    };
  });
  createEffect(
    () => {
      const value = session();
      return value !== undefined && value.state !== "ready";
    },
    (over) => {
      if (over && held) setHeld(false);
    },
  );

  const send = (action: ShiplyInputAction) => {
    if (!held) return;
    void calls.control({ ...ref, holder, op: "input", action }).catch(() => undefined);
  };
  const point = (event: { clientX: number; clientY: number }, clamp = false) =>
    image
      ? screenPoint(
          event,
          image.getBoundingClientRect(),
          { width: image.naturalWidth, height: image.naturalHeight },
          clamp,
        )
      : null;
  const onPointerDown = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    if (!held || event.button !== 0) return;
    const at = point(event);
    if (!at) return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    press = { at, time: event.timeStamp };
  };
  const onPointerUp = (event: PointerEvent) => {
    const start = press;
    press = null;
    const end = point(event, true);
    if (start && end) send(pointerAction(start.at, end, event.timeStamp - start.time));
  };
  const onWheel = (event: WheelEvent) => {
    if (!held) return;
    event.preventDefault();
    const at = point(event);
    if (!at || event.timeStamp - lastWheel < WHEEL_PAUSE) return;
    lastWheel = event.timeStamp;
    const action = wheelAction(event.deltaX, event.deltaY, at);
    if (action) send(action);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const action = held ? keyAction(event) : null;
    if (!action) return;
    event.preventDefault();
    send(action);
  };
  const onPaste = (event: ClipboardEvent) => {
    const text = event.clipboardData?.getData("text/plain");
    if (!held || !text) return;
    event.preventDefault();
    send({ type: "type", text: text.slice(0, 2_000) });
  };

  return (
    <aside class="browser-panel device-panel shiply-pane" aria-label={t("conversation.sidePanel.pane.device")}>
      <header class="file-preview-header device-panel-header">
        <Smartphone class="file-preview-file-icon side-panel-pane-title" aria-hidden="true" />
        <h2 class="side-panel-pane-title">{session()?.device.name ?? t("shiply.card.label")}</h2>
        <span class="device-panel-os">{session()?.device.os}</span>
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
      <div class="device-panel-body" ref={visibility.watch}>
        <Show
          when={session()}
          fallback={
            <Show when={read.failed()} fallback={<Skeleton class="shiply-screen-skeleton" />}>
              <div class="device-panel-message" role="alert">
                <p class="device-panel-message-body">{t("shiply.state.reconnecting")}</p>
              </div>
            </Show>
          }
        >
          {(value) => (
            <Show
              when={sessionRuns(value())}
              fallback={
                <>
                  <p class="shiply-status" role="status">
                    {t("shiply.pane.ended")}
                  </p>
                  <Show when={value().replay.state === "ready"}>
                    <div class="device-panel-stage">
                      <Loading>
                        <ShiplyReplay calls={calls} session={ref} />
                      </Loading>
                    </div>
                  </Show>
                </>
              }
            >
              <p class="shiply-meta">
                <span class="shiply-status" role="status">
                  {read.failed()
                    ? t("shiply.state.reconnecting")
                    : holding()
                      ? t("shiply.state.youControl")
                      : value().control === "person"
                        ? t("shiply.state.personControls")
                        : t("shiply.state.agentControls")}
                </span>
                <span>{sessionCost(value(), (cents) => format.currencyUsd(cents / 100), t)}</span>
              </p>
              <div
                class={["device-panel-stage", "shiply-stage", { "shiply-stage-held": holding() }]}
                role="application"
                tabindex={holding() ? 0 : -1}
                aria-label={t("shiply.screen.alt", { name: value().device.name })}
                onPointerDown={onPointerDown}
                onPointerUp={onPointerUp}
                onPointerCancel={() => {
                  press = null;
                }}
                onWheel={onWheel}
                onKeyDown={onKeyDown}
                onPaste={onPaste}
              >
                <ShiplyScreen
                  calls={calls}
                  session={ref}
                  interval={PANE_FRAME_INTERVAL}
                  active={visibility.visible() && value().state === "ready"}
                  alt={t("shiply.screen.alt", { name: value().device.name })}
                  class="shiply-pane-image"
                  imageRef={(element) => {
                    image = element;
                  }}
                />
              </div>
              <Show when={problem()}>
                {(text) => (
                  <p class="shiply-error" role="alert">
                    {text()}
                  </p>
                )}
              </Show>
              <div class="device-panel-actions shiply-actions">
                <Show
                  when={holding()}
                  fallback={
                    <Button
                      type="button"
                      size="sm"
                      class="shiply-action"
                      disabled={busy() || value().state !== "ready"}
                      onClick={() => void take()}
                    >
                      {t("shiply.action.takeControl")}
                    </Button>
                  }
                >
                  <Button type="button" size="sm" variant="secondary" class="shiply-action" onClick={resume}>
                    {t("shiply.action.release")}
                  </Button>
                </Show>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  class="shiply-action"
                  disabled={busy() || value().state === "stopping"}
                  onClick={() => void stop()}
                >
                  {t("shiply.action.stop")}
                </Button>
              </div>
            </Show>
          )}
        </Show>
      </div>
    </aside>
  );
}
