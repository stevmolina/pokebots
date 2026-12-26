/**
 * Preview-only chat clutter options on the real desktop chat.
 * Before leaves every row in place. B folds a day into its date divider.
 * C moves the same rows into a header Activity drawer and leaves the failure in the chat.
 */

import { Button } from "@pokebots/ui";
import type { AgentMessage } from "@pokebots/ui/data";
import { Portal } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import {
  CHAT_DAY_OPTIONS_COUNTS,
  type ChatDayId,
  type ChatDayOptionsRow,
  chatDayOptionsByDay,
  chatDayOptionsClock,
  chatDayOptionsMessages,
  chatDayOptionsRoutineIds,
} from "./chat-day-options-fixture";
import { StoryConversation } from "./conversation-story-support";
import "./ChatDayOptionsPrototype.css";

export type ChatDayPreviewMode = "before" | "divider" | "activity";

const DAY_ORDER = ["yesterday", "today"] as const;

function dayTitle(day: ChatDayId): string {
  return day === "today" ? "Today" : "Yesterday";
}

function dividerText(day: ChatDayId): string {
  const counts = CHAT_DAY_OPTIONS_COUNTS[day];
  return `▸  ${dayTitle(day)}   ·   ${counts.tasks - counts.failures ? "5 routines   ·   " : ""}${counts.agentMessages} agent messages`;
}

function sentinel(day: ChatDayId): AgentMessage {
  const date = chatDayOptionsClock(day, 0);
  return {
    id: `chat-day-sentinel:${day}`,
    author: "agent",
    body: dividerText(day),
    time: date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }),
    createdAt: date.toISOString(),
    kind: "text",
  };
}

function visibleMessages(mode: ChatDayPreviewMode, expanded: ReadonlySet<ChatDayId>): AgentMessage[] {
  if (mode === "before") return chatDayOptionsMessages();
  const messages: AgentMessage[] = [];
  for (const day of DAY_ORDER) {
    if (mode === "divider") messages.push(sentinel(day));
    for (const row of chatDayOptionsByDay(day)) {
      if (mode === "divider") {
        if (row.role === "human" || row.failed || expanded.has(day)) messages.push(row.message);
        continue;
      }
      if (row.role === "human" || row.failed) messages.push(row.message);
    }
  }
  return messages;
}

function drawerRows(day: ChatDayId): ChatDayOptionsRow[] {
  return chatDayOptionsByDay(day).filter((row) => row.role !== "human" && !row.failed);
}

function sentinelDay(row: HTMLElement): ChatDayId | undefined {
  const id = row.getAttribute("data-chat-search-message");
  if (id === "chat-day-sentinel:yesterday") return "yesterday";
  if (id === "chat-day-sentinel:today") return "today";
  return undefined;
}

function bindDayDividers(root: HTMLElement, expanded: ReadonlySet<ChatDayId>, toggle: (day: ChatDayId) => void): void {
  for (const row of root.querySelectorAll<HTMLElement>('[data-chat-search-message^="chat-day-sentinel:"]')) {
    const day = sentinelDay(row);
    if (!day) continue;
    const open = expanded.has(day);
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    row.setAttribute("aria-expanded", open ? "true" : "false");
    row.setAttribute("aria-label", open ? `Hide ${dividerText(day)}` : `Show ${dividerText(day)}`);
    if (row.dataset.dayBound === day) continue;
    row.dataset.dayBound = day;
    row.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggle(day);
    });
    row.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      toggle(day);
    });
  }
}

function rowLabel(row: ChatDayOptionsRow): string {
  const marker = row.message.actionMarker;
  if (marker?.kind === "routine-run") return marker.routineName;
  return row.message.body;
}

function ActivityDay(props: { day: ChatDayId }) {
  const tasks = () => drawerRows(props.day).filter((row) => row.role === "task");
  const notes = () => drawerRows(props.day).filter((row) => row.role === "agent-message");
  return (
    <section class="chat-day-activity-day">
      <h3>{dayTitle(props.day)}</h3>
      <Show when={tasks().length > 0}>
        <details open>
          <summary>{tasks().length} tasks</summary>
          <ul>
            <For each={tasks()}>{(row) => <li>{rowLabel(row)}</li>}</For>
          </ul>
        </details>
      </Show>
      <Show when={notes().length > 0}>
        <details>
          <summary>{notes().length} agent messages</summary>
          <ul>
            <For each={notes()}>{(row) => <li>{rowLabel(row)}</li>}</For>
          </ul>
        </details>
      </Show>
    </section>
  );
}

export function ChatDayOptionsPrototype(props: { initialMode?: ChatDayPreviewMode }) {
  const [mode, setMode] = createSignal<ChatDayPreviewMode>(props.initialMode ?? "before");
  const [expanded, setExpanded] = createSignal<ReadonlySet<ChatDayId>>(new Set());
  const [activityOpen, setActivityOpen] = createSignal(false);
  const [frame, setFrame] = createSignal<HTMLElement | undefined>();
  const [header, setHeader] = createSignal<Element | undefined>();
  const messages = createMemo(() => visibleMessages(mode(), expanded()));
  const expandedKey = createMemo(() => [...expanded()].join("|"));
  const hiddenCount = drawerRows("yesterday").length + drawerRows("today").length;
  const counts = CHAT_DAY_OPTIONS_COUNTS;

  const choose = (next: ChatDayPreviewMode) => {
    setMode(next);
    if (next !== "activity") setActivityOpen(false);
  };
  const toggleDay = (day: ChatDayId) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(day)) next.delete(day);
      else next.add(day);
      return next;
    });
  };

  createEffect(
    () => frame(),
    (root) => {
      if (!root) return;
      const sync = () => setHeader(root.querySelector(".conversation-header") ?? undefined);
      sync();
      const observer = new MutationObserver(sync);
      observer.observe(root, { childList: true, subtree: true });
      return () => observer.disconnect();
    },
  );

  createEffect(
    () => ({ root: frame(), current: mode(), days: expandedKey() }),
    ({ root, current }) => {
      if (!root || current !== "divider") return;
      const apply = () => bindDayDividers(root, expanded(), toggleDay);
      apply();
      const observer = new MutationObserver(apply);
      observer.observe(root, { childList: true, subtree: true });
      return () => observer.disconnect();
    },
  );

  return (
    <div class="chat-day-options">
      <div class="chat-day-options-switch" role="toolbar" aria-label="Chat clutter preview">
        <Button
          type="button"
          size="sm"
          variant={mode() === "before" ? "secondary" : "ghost"}
          aria-pressed={mode() === "before" ? "true" : "false"}
          onClick={() => choose("before")}
        >
          Before
        </Button>
        <Button
          type="button"
          size="sm"
          variant={mode() === "divider" ? "secondary" : "ghost"}
          aria-pressed={mode() === "divider" ? "true" : "false"}
          onClick={() => choose("divider")}
        >
          B. Date divider
        </Button>
        <Button
          type="button"
          size="sm"
          variant={mode() === "activity" ? "secondary" : "ghost"}
          aria-pressed={mode() === "activity" ? "true" : "false"}
          onClick={() => choose("activity")}
        >
          C. Activity
        </Button>
        <p class="chat-day-options-note">
          {`Yesterday: ${counts.yesterday.tasks} tasks and ${counts.yesterday.agentMessages} agent messages. Today: ${counts.today.tasks} task and ${counts.today.agentMessages} agent messages. ${counts.today.failures} failure. One human exchange.`}
        </p>
      </div>
      <div class="chat-day-options-frame" ref={setFrame}>
        <StoryConversation messages={messages()} availableRoutineIds={chatDayOptionsRoutineIds()} />
        <Show when={mode() === "activity" && header()} keyed>
          {(mount) => (
            <Portal mount={mount}>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                class="chat-day-activity-button no-drag"
                aria-expanded={activityOpen() ? "true" : "false"}
                aria-controls="chat-day-activity"
                onClick={() => {
                  setActivityOpen((open) => !open);
                }}
              >
                {`Activity, ${hiddenCount}`}
              </Button>
            </Portal>
          )}
        </Show>
        <Show when={mode() === "activity" && activityOpen()}>
          <section class="chat-day-activity-panel" id="chat-day-activity" aria-label="Activity">
            <h2>Activity</h2>
            <p>Completed tasks and agent messages. The failure stays in the chat.</p>
            <For each={DAY_ORDER}>{(day) => <ActivityDay day={day} />}</For>
          </section>
        </Show>
      </div>
    </div>
  );
}
