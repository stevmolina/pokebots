import { type ChatActivity, chatListText } from "@pokebots/team-client/chat-state";
import { type TextValue, useText } from "@pokebots/ui/text";
import { createEffect, createStore, createUniqueId, onSettled, Show } from "solid-js";
import { AnchoredTooltip } from "../AnchoredTooltip";

type ActivitySide = "left" | "right";

export function chatActivityLabel(activity: ChatActivity, t: TextValue["t"]): string {
  return t(chatListText[activity]);
}

interface ObservedMark {
  element: HTMLSpanElement;
  threadKey: string;
  side: ActivitySide;
  inView: boolean;
}

const observedMarks = new Map<Element, ObservedMark>();
const marksByThread = new Map<string, Set<ObservedMark>>();
const VISIBLE_THRESHOLD = 0.01;
let markObserver: IntersectionObserver | undefined;

function updateAnimation(threadKey: string) {
  const marks = marksByThread.get(threadKey);
  if (!marks) return;
  let active: ObservedMark | undefined;
  for (const mark of marks) {
    if (!mark.inView) continue;
    active ??= mark;
    if (mark.side === "right") {
      active = mark;
      break;
    }
  }
  for (const mark of marks) {
    mark.element.toggleAttribute("data-animated", mark === active);
  }
}

function observeMark(element: HTMLSpanElement, threadKey: string, side: ActivitySide) {
  if (typeof IntersectionObserver === "undefined") return;
  markObserver ??= new IntersectionObserver(
    (entries) => {
      const changedThreads = new Set<string>();
      for (const entry of entries) {
        const mark = observedMarks.get(entry.target);
        if (!mark) continue;
        mark.inView = entry.isIntersecting && entry.intersectionRatio >= VISIBLE_THRESHOLD;
        changedThreads.add(mark.threadKey);
      }
      for (const key of changedThreads) updateAnimation(key);
    },
    { threshold: VISIBLE_THRESHOLD },
  );

  const mark: ObservedMark = { element, threadKey, side, inView: false };
  const threadMarks = marksByThread.get(threadKey) ?? new Set<ObservedMark>();
  marksByThread.set(threadKey, threadMarks);
  threadMarks.add(mark);
  observedMarks.set(element, mark);
  markObserver.observe(element);

  return () => {
    markObserver?.unobserve(element);
    observedMarks.delete(element);
    threadMarks.delete(mark);
    element.removeAttribute("data-animated");
    if (threadMarks.size === 0) marksByThread.delete(threadKey);
    else updateAnimation(threadKey);
    if (observedMarks.size === 0) {
      markObserver?.disconnect();
      markObserver = undefined;
    }
  };
}

// The approved motion needs separate paths for the scan, strokes, check and cursor.
function ActivityPaths(props: { activity: ChatActivity }) {
  switch (props.activity) {
    case "working":
      return <path class="chat-activity-working" d="M12 3a9 9 0 1 1-9 9" />;
    case "thinking":
      return (
        <g class="chat-activity-dots">
          <circle cx="5" cy="12" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="19" cy="12" r="2" />
        </g>
      );
    case "searching":
      return (
        <g class="chat-activity-search">
          <circle cx="9" cy="11" r="6.5" />
          <path d="M14 16l5 5" />
        </g>
      );
    case "reading":
      return (
        <>
          <path opacity=".35" d="M3 5h18M3 10h15M3 15h18M3 20h11" />
          <path class="chat-activity-scan" d="M3 5h18" />
        </>
      );
    case "editing":
      return (
        <>
          <path opacity=".25" d="M3 6h17M3 12h13M3 18h10" />
          <g class="chat-activity-write">
            <svg aria-hidden="true" x="2.15" width="41.7" height="24" viewBox="2.15 0 41.7 24">
              <path d="M3 6h17M3 12h13M3 18h10" />
            </svg>
          </g>
        </>
      );
    case "testing":
      return (
        <>
          <circle cx="12" cy="12" r="9" opacity=".55" />
          <g class="chat-activity-check">
            <svg aria-hidden="true" x="6.15" width="10.9" height="24" viewBox="6.15 0 10.9 24">
              <path d="M7 12l3 3 7-7" />
            </svg>
          </g>
        </>
      );
    case "running":
      return (
        <>
          <path d="M4 6l6 6-6 6" />
          <path class="chat-activity-cursor" d="M12 18h9" />
        </>
      );
  }
}

export function ChatActivityMark(props: {
  activity: ChatActivity;
  threadKey: string;
  side: ActivitySide;
  reconnecting?: boolean | undefined;
}) {
  const { t } = useText();
  const tooltipId = createUniqueId();
  const [tooltip, setTooltip] = createStore({ hovered: false, focused: false, pressed: false });
  const tooltipOpen = () => tooltip.hovered || tooltip.focused || tooltip.pressed;
  const label = () => (props.reconnecting ? t("sidebar.thread.reconnecting") : chatActivityLabel(props.activity, t));
  let element!: HTMLSpanElement;

  createEffect(
    () => ({ threadKey: props.threadKey, side: props.side, reconnecting: props.reconnecting }),
    ({ threadKey, side, reconnecting }) => {
      if (!reconnecting) return observeMark(element, threadKey, side);
    },
  );

  onSettled(() => {
    const row = element.closest("button, [role='button']");
    const enter = (event: PointerEvent) => {
      if (event.pointerType !== "touch")
        setTooltip((state) => {
          state.hovered = true;
        });
    };
    const leave = () =>
      setTooltip((state) => {
        state.hovered = false;
      });
    const focus = () =>
      setTooltip((state) => {
        state.focused = row?.matches(":focus-visible") ?? false;
      });
    const blur = () =>
      setTooltip((state) => {
        state.focused = false;
        state.pressed = false;
      });
    const press = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      setTooltip((state) => {
        state.pressed = !state.pressed;
      });
    };

    element.addEventListener("pointerenter", enter);
    element.addEventListener("pointerleave", leave);
    element.addEventListener("click", press);
    row?.addEventListener("focus", focus);
    row?.addEventListener("blur", blur);
    focus();
    return () => {
      element.removeEventListener("pointerenter", enter);
      element.removeEventListener("pointerleave", leave);
      element.removeEventListener("click", press);
      row?.removeEventListener("focus", focus);
      row?.removeEventListener("blur", blur);
    };
  });

  createEffect(tooltipOpen, (open) => {
    if (!open) return;
    const dismiss = () =>
      setTooltip((state) => {
        state.hovered = false;
        state.focused = false;
        state.pressed = false;
      });
    const pressOutside = (event: PointerEvent) => {
      if (!event.composedPath().includes(element)) dismiss();
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    const ownerDocument = element.ownerDocument;
    ownerDocument.addEventListener("pointerdown", pressOutside, true);
    ownerDocument.addEventListener("keydown", dismissOnEscape, true);
    return () => {
      ownerDocument.removeEventListener("pointerdown", pressOutside, true);
      ownerDocument.removeEventListener("keydown", dismissOnEscape, true);
    };
  });

  return (
    <>
      <span class="chat-activity-mark" aria-hidden="true" ref={element}>
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <Show when={props.activity} keyed>
            {(activity) => <ActivityPaths activity={activity} />}
          </Show>
        </svg>
      </span>
      <Show when={tooltipOpen()}>
        <AnchoredTooltip id={tooltipId} anchor={element} content={label()} />
      </Show>
    </>
  );
}
