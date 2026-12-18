import { createEffect, createSignal, createUniqueId, For, Show } from "solid-js";
import { Button } from "../../button";
import type { AgentProfile } from "../../data";
import { ChevronUp } from "../../icons";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";

export interface BackgroundWorker {
  id: string;
  agent: AgentProfile | undefined;
  title: string;
  since: string;
  state: "running";
  activity?: string | null | undefined;
  step?: number | undefined;
  total?: number | undefined;
  onOpen: () => void;
}

export function BackgroundWorkers(props: { items: readonly BackgroundWorker[] }) {
  const { t, format } = useText();
  const [now, setNow] = createSignal(Date.now());
  const [collapsed, setCollapsed] = createSignal<string>();
  const listId = createUniqueId();
  const expanded = () => !props.items.some((item) => item.id === collapsed());
  createEffect(
    () => props.items.length > 0,
    (active) => {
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
      <div class="worker-tree">
        <Button
          variant="ghost"
          class="worker-heading"
          aria-expanded={expanded() ? "true" : "false"}
          aria-controls={listId}
          onClick={() => setCollapsed(expanded() ? props.items[0]?.id : undefined)}
        >
          <AgentAvatar agent={props.items[0]?.agent} mood="working" />
          {t("chat.subagents.running", { count: props.items.length })}
          <ChevronUp aria-hidden="true" />
        </Button>
        <ul class="sidebar-tree-list" id={listId} hidden={!expanded()}>
          <For each={props.items} keyed={(item) => item.id}>
            {(item) => {
              const step = () => item().step ?? 0;
              const total = () => item().total ?? 0;
              return (
                <li>
                  <Button
                    variant="ghost"
                    class="worker-line"
                    title={[item().title, item().activity].filter(Boolean).join(" · ")}
                    onClick={() => item().onOpen()}
                  >
                    <span class="worker-name">{item().title}</span>
                    <span class="worker-activity">{item().activity || t("chat.workers.running")}</span>
                    <Show when={step() > 0 && step() <= total()}>
                      <span class="worker-meter" aria-hidden="true">
                        <For each={Array.from({ length: Math.min(total(), 16) }, (_, i) => i)}>
                          {(i) => <span data-filled={i < Math.ceil((step() * Math.min(total(), 16)) / total())} />}
                        </For>
                      </span>
                      <span class="worker-step">{t("chat.workers.step", { current: step(), total: total() })}</span>
                    </Show>
                    <span class="worker-time">{elapsed(item().since)}</span>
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
