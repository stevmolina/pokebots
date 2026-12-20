import type { AgentTask } from "@pokebots/contracts/ipc";
import { Button, ChevronDown, CircleCheck, LoaderCircle, Minus, X } from "@pokebots/ui";
import { sidebarMessageTime } from "@pokebots/ui/features/sidebar/sidebar-filtering";
import { useText } from "@pokebots/ui/text";
import { createSignal, createUniqueId, For, Show } from "solid-js";
import { ThreadTitle } from "./ThreadTitle";

export interface ChatLineageProps {
  /** The workers that run or wait to start. */
  running: readonly AgentTask[];
  /** The workers that ended, the newest first. */
  previous: readonly AgentTask[];
  onOpen: (agentId: string, taskId: string) => void;
}

/** The workers that the open chat started: the ones at work, then the ended ones behind a disclosure. */
export function ChatLineage(props: ChatLineageProps) {
  const { t } = useText();
  const [open, setOpen] = createSignal(false);
  const id = createUniqueId();
  return (
    <Show when={props.running.length + props.previous.length > 0}>
      <section class="chat-lineage" aria-labelledby={`${id}-title`}>
        <h3 id={`${id}-title`} class="chat-lineage-title">
          {props.running.length > 0
            ? t("conversation.lineage.titleRunning", { count: props.running.length })
            : t("conversation.lineage.title")}
        </h3>
        <Show when={props.running.length > 0}>
          <ul class="chat-lineage-list">
            <For each={props.running} keyed={(task) => task.id}>
              {(task) => <LineageRow task={task()} onOpen={props.onOpen} />}
            </For>
          </ul>
        </Show>
        <Show when={props.previous.length > 0}>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            class="chat-lineage-previous"
            aria-expanded={open() ? "true" : "false"}
            aria-controls={open() ? `${id}-previous` : undefined}
            onClick={() => setOpen((shown) => !shown)}
          >
            <span>{t("conversation.lineage.previous", { count: props.previous.length })}</span>
            <ChevronDown aria-hidden="true" />
          </Button>
          <Show when={open()}>
            <ul class="chat-lineage-list" id={`${id}-previous`}>
              <For each={props.previous} keyed={(task) => task.id}>
                {(task) => <LineageRow task={task()} onOpen={props.onOpen} />}
              </For>
            </ul>
          </Show>
        </Show>
      </section>
    </Show>
  );
}

function LineageRow(props: { task: AgentTask; onOpen: ChatLineageProps["onOpen"] }) {
  const { t, format } = useText();
  const state = () => {
    if (props.task.state === "running") return "running";
    if (props.task.state === "queued") return "queued";
    if (props.task.outcome === "failed") return "failed";
    return props.task.outcome === "completed" ? "completed" : "stopped";
  };
  const label = () => {
    const kind = state();
    return kind === "queued" ? t("conversation.tasks.state.queued") : t(`chat.subagents.state.${kind}`);
  };
  return (
    <li>
      <Button
        variant="ghost"
        type="button"
        class="chat-lineage-row"
        data-state={state()}
        onClick={() => props.onOpen(props.task.agentId, props.task.id)}
      >
        <Show
          when={state() === "running" || state() === "queued"}
          fallback={
            <Show
              when={state() === "completed"}
              fallback={
                <Show when={state() === "failed"} fallback={<Minus aria-hidden="true" />}>
                  <X aria-hidden="true" />
                </Show>
              }
            >
              <CircleCheck aria-hidden="true" />
            </Show>
          }
        >
          <LoaderCircle aria-hidden="true" />
        </Show>
        <span class="chat-lineage-copy">
          <ThreadTitle class="chat-lineage-name" title={props.task.title} />
          <span class="chat-lineage-state">{props.task.progress || label()}</span>
        </span>
        <span class="chat-lineage-time">{sidebarMessageTime(props.task.updatedAt, format)}</span>
      </Button>
    </li>
  );
}
