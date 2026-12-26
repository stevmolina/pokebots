import type {
  AgentDockInputRect,
  QuickChatAction,
  QuickChatPresentation,
  QuickChatState,
} from "@pokebots/contracts/ipc";
import type { AgentDockShapeRect } from "@pokebots/ui/features/agent-dock/AgentDock";
import type { AgentDockChatModel } from "@pokebots/ui/features/agent-dock/AgentDockChatLog";
import { QuickChat } from "@pokebots/ui/features/quick-chat/QuickChat";
import { useText } from "@pokebots/ui/text";
import { createEffect, createMemo, createSignal, onSettled } from "solid-js";
import { currentDevicePlatform, deviceSendShortcut } from "../../send-shortcut-preference";
import { windowShape } from "../../window-shape";
import { dockChatAnswers, dockChatModel } from "../agent-dock/agent-dock-chat";
import { createAgentDockVoice } from "../agent-dock/agent-dock-voice";
import { quickChatPort } from "./quick-chat-port";

/** Linux: the window shape is the bar and its shadow, because nothing outside the shape shows. */
const SHAPED_WINDOW = currentDevicePlatform() === "linux";
/** Windows gives the window the pointer moves only in the zone that it reports. */
const POINTER_ZONE_WINDOW = currentDevicePlatform() === "win32";
/** The shadow of the bar at its sides, over it and under it. See `quick-chat.css`. */
const SHADOW = { side: 30, top: 20, bottom: 40 };
/** Main hears of a lost focus after this time, when the focus did not come back. */
const BLUR_DELAY_MS = 120;

const CLOSED: QuickChatState = {
  open: false,
  openCount: 0,
  picking: false,
  picker: "unsupported",
  permissions: { screen: false, accessibility: false },
  picks: [],
  pickError: null,
};

/**
 * Quick Chat in its own window above the other apps. The main renderer owns the conversations: this
 * window shows what it publishes and sends each action back. Main sends the messages and owns the
 * window, the shortcut and the picked parts of the screen.
 *
 * The window is larger than the bar. It lets the pointer through, except over the bar.
 */
export function QuickChatSurface() {
  const { t, errorMessage } = useText();
  const [presentation, setPresentation] = createSignal<QuickChatPresentation | null>(null);
  const [state, setState] = createSignal<QuickChatState>(CLOSED);
  const [blurRequest, setBlurRequest] = createSignal(0);
  const serverId = createMemo(() => presentation()?.serverId ?? null);
  const perform = (action: QuickChatAction) => quickChatPort().performAction(action);
  const send = (action: QuickChatAction) => void perform(action).catch(() => undefined);

  /* A streamed answer brings a new chat many times. A message that did not change stays the same object,
     so its row is not drawn again. */
  const chat = createMemo((previous: { agentId: string; model: AgentDockChatModel } | null = null) => {
    const current = presentation()?.chat;
    if (current?.seat.kind !== "agent") return null;
    const model = dockChatModel(current);
    const known = new Map(previous?.model.messages.map((message) => [message.id, message]));
    return {
      agentId: current.seat.id,
      model: {
        ...model,
        messages: model.messages.map((message) => {
          const before = known.get(message.id);
          return before && JSON.stringify(before) === JSON.stringify(message) ? before : message;
        }),
      },
    };
  });
  const voice = createAgentDockVoice(() => serverId() ?? "local");
  const answers = createMemo(() => dockChatAnswers(serverId() ?? "", perform));

  let bar: AgentDockShapeRect | null = null;
  let sentShape = "";
  let interactive: boolean | null = null;
  let openings = 0;
  /** Linux: main hides the window by its shape until the first frame of an opening is on the screen. */
  let shapeHeld = false;

  /** A menu, a tooltip or the mention list, which can be outside the bar. */
  const overlayOpen = () => document.querySelector(".ui-action-menu, .ui-tooltip, .mention-picker") !== null;

  function receiveState(value: QuickChatState): void {
    if (SHAPED_WINDOW && value.open && value.openCount !== openings) {
      shapeHeld = true;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          shapeHeld = false;
          sentShape = "";
          syncShape();
        }),
      );
    }
    openings = value.openCount;
    setState(value);
  }

  function syncShape(): void {
    if (shapeHeld || (!SHAPED_WINDOW && !POINTER_ZONE_WINDOW)) return;
    const whole = { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
    const shape: AgentDockInputRect[] = windowShape(
      overlayOpen()
        ? [whole]
        : bar
          ? [
              {
                x: bar.x - SHADOW.side,
                y: bar.y - SHADOW.top,
                width: bar.width + SHADOW.side * 2,
                height: bar.height + SHADOW.top + SHADOW.bottom,
              },
            ]
          : [],
    );
    const key = JSON.stringify(shape);
    if (key === sentShape) return;
    sentShape = key;
    void quickChatPort()
      .setInputRegion(shape)
      .catch(() => undefined);
  }

  function setInteractive(next: boolean, keyboard: boolean): void {
    if (interactive === next && !keyboard) return;
    interactive = next;
    void quickChatPort()
      .setInteractive({ interactive: next, keyboard })
      .catch(() => undefined);
  }

  // Main lets the pointer through again at each opening.
  createEffect(
    () => state().openCount,
    () => {
      interactive = null;
    },
  );

  onSettled(() => {
    let receivedState = false;
    let receivedPresentation = false;
    const port = quickChatPort();
    const stopState = port.onState((value) => {
      receivedState = true;
      receiveState(value);
    });
    const stopPresentation = port.onPresentation((value) => {
      receivedPresentation = true;
      setPresentation(value);
    });
    void Promise.all([port.getPresentation(), port.getState()])
      .then(([nextPresentation, nextState]) => {
        if (!receivedPresentation) setPresentation(nextPresentation);
        if (!receivedState) receiveState(nextState);
      })
      .catch(() => undefined);

    const onBar = (event: MouseEvent) => {
      const target = event.target;
      return (
        target instanceof Element &&
        target !== document.documentElement &&
        target !== document.body &&
        target.id !== "root"
      );
    };
    const onPointer = (event: MouseEvent) => setInteractive(onBar(event), false);
    const onLeave = () => setInteractive(false, false);
    // A click on the bar takes the keyboard back from another app.
    const onDown = (event: MouseEvent) => {
      if (onBar(event) && !document.hasFocus()) setInteractive(true, true);
    };
    /* The shortcut itself can take the focus for a moment on X11. Only a focus that stays away counts. */
    let blurTimer: ReturnType<typeof setTimeout> | undefined;
    const onBlur = () => {
      clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        if (!document.hasFocus()) setBlurRequest((value) => value + 1);
      }, BLUR_DELAY_MS);
    };
    const overlays = new MutationObserver(syncShape);
    overlays.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("mouseover", onPointer);
    document.addEventListener("mousemove", onPointer);
    document.addEventListener("mousedown", onDown);
    document.documentElement.addEventListener("mouseleave", onLeave);
    window.addEventListener("blur", onBlur);
    window.addEventListener("resize", syncShape);
    return () => {
      stopState();
      stopPresentation();
      clearTimeout(blurTimer);
      overlays.disconnect();
      document.removeEventListener("mouseover", onPointer);
      document.removeEventListener("mousemove", onPointer);
      document.removeEventListener("mousedown", onDown);
      document.documentElement.removeEventListener("mouseleave", onLeave);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("resize", syncShape);
    };
  });

  /** A retry of a failed message keeps its id, so the agent gets the message once. */
  let failed: { agentId: string; text: string; clientMessageId: string } | null = null;

  return (
    <QuickChat
      open={state().open}
      openCount={state().openCount}
      blurRequest={blurRequest()}
      agents={presentation()?.agents ?? []}
      agentId={presentation()?.agentId ?? null}
      chat={(agentId) => {
        const current = chat();
        return current?.agentId === agentId ? current.model : null;
      }}
      picker={state().picker}
      picking={state().picking}
      picks={state().picks}
      pickError={state().pickError}
      sendShortcut={deviceSendShortcut()}
      voice={voice}
      answers={serverId() ? answers() : undefined}
      onSelectAgent={(agentId) => {
        const server = serverId();
        if (server) send({ type: "select-agent", serverId: server, agentId });
      }}
      onSend={async ({ agentId, text, pickIds }) => {
        const server = serverId();
        if (!server) return { error: t("chat.errorStatus.send") };
        const clientMessageId =
          failed && failed.agentId === agentId && failed.text === text ? failed.clientMessageId : crypto.randomUUID();
        // The agent of the last message is the last used agent, also when the user did not choose it here.
        send({ type: "select-agent", serverId: server, agentId });
        try {
          await perform({ type: "send", serverId: server, agentId, text, clientMessageId, pickIds });
          failed = null;
          return { messageId: clientMessageId };
        } catch (error) {
          failed = { agentId, text, clientMessageId };
          return { error: errorMessage(error, t("chat.errorStatus.send")) };
        }
      }}
      onStartPick={() => send({ type: "start-pick" })}
      onStopPick={() => send({ type: "stop-pick" })}
      onRemovePick={(pickId) => send({ type: "remove-pick", pickId })}
      onOpenPermission={(permission) => send({ type: "open-permission", permission })}
      onOpenInApp={(agentId) => {
        const server = serverId();
        if (server) send({ type: "open-agent", serverId: server, agentId });
      }}
      onOpenLink={(url) => send({ type: "open-link", url })}
      onClose={() => send({ type: "close" })}
      onShapeChange={(shape) => {
        bar = shape;
        syncShape();
      }}
    />
  );
}
