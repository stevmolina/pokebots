import type { AppTextKey } from "@pokebots/i18n";
import { createEffect, createMemo, createSignal, createUniqueId, For, Show } from "solid-js";
import { Button } from "../../button";
import type { AgentProfile } from "../../data";
import { ChevronUp } from "../../icons";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import { SIDEBAR_WAIT_ACTION } from "../sidebar/sidebar-filtering";
import type { SidebarWaitReason } from "../sidebar/sidebar-thread-shelves";

export type BackgroundWorkerState = "waiting" | "running" | "queued" | "completed" | "failed" | "stopped";

export interface BackgroundWorker {
  id: string;
  recipientAgentId?: string;
  agent: AgentProfile | undefined;
  /** The agent that does the work, when it is not the agent of this chat. */
  name?: string | undefined;
  title: string;
  since: string;
  updatedAt?: string | undefined;
  state: BackgroundWorkerState;
  /** What the work waits for from the person. */
  wait?: SidebarWaitReason | undefined;
  /** The current step, or why the work failed. */
  activity?: string | null | undefined;
  step?: number | undefined;
  total?: number | undefined;
  /** 0 for work of this chat, 1 for work that this work started, and so on. */
  depth?: number | undefined;
  /** A chat of its own that this chat started. This chat does not wait for it. */
  linked?: boolean | undefined;
  /** The server is away, so this is the last known state. */
  stale?: boolean | undefined;
  onOpen: () => void;
}

/** The counts: what a person must act on comes first. */
const COUNT_LABEL = [
  ["waiting", "common.delegated.waiting"],
  ["running", "common.delegated.running"],
  ["queued", "common.delegated.queued"],
  ["failed", "common.delegated.failed"],
  ["stopped", "common.delegated.stopped"],
  ["completed", "common.delegated.completed"],
] as const satisfies readonly (readonly [BackgroundWorkerState, string])[];

const STATE_LABEL = {
  waiting: "common.chatActivity.needsYou",
  running: "chat.workers.running",
  queued: "conversation.tasks.state.queued",
  completed: "chat.subagents.state.completed",
  failed: "chat.subagents.state.failed",
  stopped: "chat.subagents.state.stopped",
} as const satisfies Record<BackgroundWorkerState, AppTextKey>;

const isActive = ({ state }: BackgroundWorker) => state === "waiting" || state === "running" || state === "queued";

/**
 * The work that this chat gave to other agents, above the message box. One line has the counts, the
 * current step and the last update; it opens to a row for each piece of work. A chat of its own that this
 * chat started has a row, and it is not in the counts while other work runs.
 */
export function BackgroundWorkers(props: { items: readonly BackgroundWorker[]; embedded?: boolean }) {
  const { t, format } = useText();
  const [now, setNow] = createSignal(Date.now());
  const listId = createUniqueId();
  const [opened, setOpened] = createSignal(false);
  const [changedAt, setChangedAt] = createSignal(0);
  const active = createMemo(() => props.items.some(isActive));
  const stale = () => props.items.some((item) => item.stale);
  const expanded = () => props.embedded || opened();
  const own = () => props.items.filter((item) => !item.linked);
  const summary = () => {
    const items = own();
    if (items.length === 0) return t("common.delegated.linked", { count: props.items.length });
    const parts = COUNT_LABEL.flatMap(([state, label]) => {
      const count = items.filter((item) => item.state === state).length;
      return count > 0 ? [t(label, { count })] : [];
    });
    return parts.join(" · ");
  };
  /** The one thing to know now: the wait, else the newest step, else the failure. */
  const current = () => {
    const items = own().length > 0 ? own() : props.items;
    const item =
      items.find((entry) => entry.state === "waiting") ??
      items.find((entry) => entry.state === "running") ??
      items.find((entry) => entry.state === "queued") ??
      items.find((entry) => entry.state === "failed");
    return item ? `${label(item)}: ${detail(item)}` : undefined;
  };
  // A progress line does not move `updatedAt`, so the strip notes when a row changed on this device.
  createEffect(
    () => props.items.map((item) => `${item.id}:${item.state}:${item.activity ?? ""}:${item.step ?? ""}`).join("|"),
    (_, previous) => {
      if (previous === undefined) return;
      setChangedAt(Date.now());
      setNow(Date.now());
    },
  );
  const updatedAt = () =>
    Math.max(changedAt(), ...props.items.map((item) => Date.parse(item.updatedAt ?? item.since) || 0));
  createEffect(
    () => active() && !stale(),
    (ticks) => {
      if (!ticks) return;
      setNow(Date.now());
      const clock = window.setInterval(() => setNow(Date.now()), 1_000);
      return () => window.clearInterval(clock);
    },
  );
  function label(item: BackgroundWorker): string {
    return item.name ? `${item.name} · ${item.title}` : item.title;
  }
  function detail(item: BackgroundWorker): string {
    if (item.state === "waiting") return t(item.wait ? SIDEBAR_WAIT_ACTION[item.wait] : STATE_LABEL.waiting);
    if (item.state === "running") return item.activity || t(STATE_LABEL.running);
    const state = t(STATE_LABEL[item.state]);
    return item.state === "failed" && item.activity ? `${state}: ${item.activity}` : state;
  }
  function elapsed(start: number) {
    const seconds = start > 0 ? Math.max(0, Math.floor((now() - start) / 1_000)) : 0;
    const unit = (value: number, name: "day" | "hour" | "minute" | "second") =>
      format.number(value, { style: "unit", unit: name, unitDisplay: "narrow" });
    // A long run reads "2h 5m" or "88d", not thousands of minutes.
    if (seconds >= 86_400) return unit(Math.floor(seconds / 86_400), "day");
    if (seconds >= 3_600)
      return `${unit(Math.floor(seconds / 3_600), "hour")} ${unit(Math.floor((seconds % 3_600) / 60), "minute")}`;
    return seconds >= 60 ? unit(Math.floor(seconds / 60), "minute") : unit(seconds, "second");
  }
  return (
    <Show when={props.items.length}>
      <div class="worker-tree" data-embedded={props.embedded ? "" : undefined} data-stale={stale() ? "" : undefined}>
        <Show when={!props.embedded}>
          <Button
            variant="ghost"
            class="worker-heading"
            aria-expanded={expanded() ? "true" : "false"}
            aria-controls={listId}
            onClick={() => setOpened(!opened())}
          >
            <AgentAvatar agent={props.items[0]?.agent} mood={active() && !stale() ? "working" : "idle"} />
            <span
              class="worker-summary"
              data-state={props.items.some((item) => item.state === "waiting") ? "waiting" : undefined}
            >
              {summary()}
            </span>
            <Show when={!expanded() && current()}>
              <span class="worker-activity">{current()}</span>
            </Show>
            <Show when={active()}>
              <span class="worker-time">
                {stale() ? t("common.delegated.stale") : t("common.delegated.updated", { time: elapsed(updatedAt()) })}
              </span>
            </Show>
            <ChevronUp aria-hidden="true" />
          </Button>
        </Show>
        <ul class={props.embedded ? "worker-details" : "sidebar-tree-list"} id={listId} hidden={!expanded()}>
          <For each={props.items} keyed={(item) => item.id}>
            {(item) => {
              const step = () => item().step ?? 0;
              const total = () => item().total ?? 0;
              const running = () => item().state === "running";
              return (
                <li>
                  <Button
                    variant="ghost"
                    class="worker-line"
                    data-state={item().state}
                    data-depth={Math.min(item().depth ?? 0, 3) || undefined}
                    title={`${label(item())} · ${detail(item())}`}
                    onClick={() => item().onOpen()}
                  >
                    <span class="worker-name">{label(item())}</span>
                    <span class="worker-activity">{detail(item())}</span>
                    <Show when={item().linked}>
                      <span class="worker-step">{t("common.delegated.linkedMark")}</span>
                    </Show>
                    <Show when={running() && step() > 0 && step() <= total()}>
                      <span class="worker-meter" aria-hidden="true">
                        <For each={Array.from({ length: Math.min(total(), 16) }, (_, i) => i)}>
                          {(i) => <span data-filled={i < Math.ceil((step() * Math.min(total(), 16)) / total())} />}
                        </For>
                      </span>
                      <span class="worker-step">{t("chat.workers.step", { current: step(), total: total() })}</span>
                    </Show>
                    <Show when={isActive(item()) && !item().stale}>
                      <span class="worker-time">{elapsed(Date.parse(item().since) || 0)}</span>
                    </Show>
                  </Button>
                </li>
              );
            }}
          </For>
        </ul>
      </div>
    </Show>
  );
}
