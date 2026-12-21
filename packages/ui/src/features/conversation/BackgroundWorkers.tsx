import { createEffect, createSignal, createUniqueId, For, Show } from "solid-js";
import { Button } from "../../button";
import type { AgentProfile } from "../../data";
import { ChevronUp } from "../../icons";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";

export interface BackgroundWorker {
  id: string;
  recipientAgentId?: string;
  agent: AgentProfile | undefined;
  title: string;
  since: string;
  state: "running" | "completed" | "failed" | "stopped";
  activity?: string | null | undefined;
  step?: number | undefined;
  total?: number | undefined;
  onOpen: () => void;
}

export function BackgroundWorkers(props: { items: readonly BackgroundWorker[]; embedded?: boolean }) {
  const { t, format } = useText();
  const [now, setNow] = createSignal(Date.now());
  const [collapsed, setCollapsed] = createSignal<string>();
  const listId = createUniqueId();
  const [opened, setOpened] = createSignal(false);
  const running = () => props.items.filter((item) => item.state === "running");
  // The rows of ended workers stay closed until the person opens them, so the message box stays quiet.
  const expanded = () =>
    props.embedded || (running().length > 0 ? !props.items.some((item) => item.id === collapsed()) : opened());
  const toggle = () => {
    if (running().length === 0) setOpened(!expanded());
    else setCollapsed(expanded() ? props.items[0]?.id : undefined);
  };
  createEffect(
    () => running().length > 0,
    (active) => {
      setOpened(false);
      if (!active) {
        setCollapsed(undefined);
        return;
      }
      setNow(Date.now());
      const clock = window.setInterval(() => setNow(Date.now()), 1_000);
      return () => window.clearInterval(clock);
    },
  );
  function elapsed(since: string) {
    const start = Date.parse(since);
    const seconds = Number.isFinite(start) ? Math.max(0, Math.floor((now() - start) / 1_000)) : 0;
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
      <div class="worker-tree" data-embedded={props.embedded ? "" : undefined}>
        <Show when={!props.embedded}>
          <Button
            variant="ghost"
            class="worker-heading"
            aria-expanded={expanded() ? "true" : "false"}
            aria-controls={listId}
            onClick={toggle}
          >
            <AgentAvatar agent={props.items[0]?.agent} mood={running().length > 0 ? "working" : "idle"} />
            {running().length > 0
              ? t("chat.subagents.running", { count: running().length })
              : t("chat.subagents.ran", { count: props.items.length })}
            <ChevronUp aria-hidden="true" />
          </Button>
        </Show>
        <ul class={props.embedded ? "worker-details" : "sidebar-tree-list"} id={listId} hidden={!expanded()}>
          <For each={props.items} keyed={(item) => item.id}>
            {(item) => {
              const step = () => item().step ?? 0;
              const total = () => item().total ?? 0;
              const activity = () => {
                const { state } = item();
                return state === "running"
                  ? item().activity || t("chat.workers.running")
                  : t(`chat.subagents.state.${state}`);
              };
              return (
                <li>
                  <Button
                    variant="ghost"
                    class="worker-line"
                    data-state={item().state}
                    title={[item().title, activity()].filter(Boolean).join(" · ")}
                    onClick={() => item().onOpen()}
                  >
                    <span class="worker-name">{item().title}</span>
                    <span class="worker-activity">{activity()}</span>
                    <Show when={item().state === "running" && step() > 0 && step() <= total()}>
                      <span class="worker-meter" aria-hidden="true">
                        <For each={Array.from({ length: Math.min(total(), 16) }, (_, i) => i)}>
                          {(i) => <span data-filled={i < Math.ceil((step() * Math.min(total(), 16)) / total())} />}
                        </For>
                      </span>
                      <span class="worker-step">{t("chat.workers.step", { current: step(), total: total() })}</span>
                    </Show>
                    <Show when={item().state === "running"}>
                      <span class="worker-time">{elapsed(item().since)}</span>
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
