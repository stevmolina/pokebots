import type { AppTextKey } from "@pokebots/i18n";
import { Button, ChevronDown, IconButton, X } from "@pokebots/ui";
import { createEffect, createMemo, createSignal, createUniqueId, For, Show, untrack } from "solid-js";
import type { AgentProfile } from "../../data";
import { useText } from "../../text";
import { AgentAvatar } from "../agents/AgentAvatar";
import type { SidebarAgentWait } from "../sidebar/sidebar-agent-states";
import { SIDEBAR_WAIT_ACTION, SIDEBAR_WAIT_TITLE, sidebarUsageResetTime } from "../sidebar/sidebar-filtering";
import { type BackgroundWorker, type BackgroundWorkerState, BackgroundWorkers } from "./BackgroundWorkers";
import { createTaskListPlayState, TaskListHeader, TaskMark, type TaskMarkState } from "./TaskList";

export type AwaitingReplyState = "asked" | "working" | "replied" | "failed";

export interface AwaitingReplyItem {
  id: string;
  recipientAgentId?: string;
  workers?: readonly BackgroundWorker[];
  continuation?: boolean;
  /** The agent that owes the reply. A remote or removed agent has no profile. */
  agent?: AgentProfile | undefined;
  name: string;
  /** Original request title and timestamp for the live worker row. */
  taskTitle?: string;
  since?: string;
  state: AwaitingReplyState;
  /** A line under the name, such as the start of a reply that waits in the queue. */
  preview?: string;
  /** A short note after the state, such as who reads the reply next. */
  detail?: string | undefined;
  /** The queued delivery of a reply, which the user can steer into the running turn. */
  deliveryId?: string | undefined;
  /**
   * What stops an agent that was asked before it can reply: a question, an approval or a browser
   * takeover in its own chat, or a usage limit. The row names it in place of "Working".
   */
  wait?: SidebarAgentWait | undefined;
}

export interface AwaitingReplyListProps {
  items: readonly AwaitingReplyItem[];
  /** The header text. The default is "Waiting for replies". */
  title?: string | undefined;
  /**
   * The header text when every row failed, so no answer comes. The default is "No replies".
   * A channel sets it for its sub-tasks. When some rows replied, the header shows the failed count.
   */
  failedTitle?: string | undefined;
  /** The list starts collapsed when this is false. */
  defaultOpen?: boolean;
  /** Hides the block. It has a close button only when this is set and no agent still works. */
  onDismiss?: () => void;
  /** Opens the chat of an agent that waits for the user, where the user can answer it. */
  onOpenAgent?: ((agentId: string) => void) | undefined;
  /** Takes a queued reply into the running turn. Set only while a turn runs. */
  onSteer?: ((deliveryId: string) => void) | undefined;
  /** Stops the work of a row that is asked or working. A channel sets it for its sub-tasks. */
  onStop?: ((id: string) => void) | undefined;
  class?: string;
}

// A worker and a request share a parent chat and recipient, but the worker protocol
// carries no message ID. Group by recipient without consuming or inferring any reply.
export function composerProgress(workers: readonly BackgroundWorker[], items: readonly AwaitingReplyItem[]) {
  const groups = new Map<string, { requests: AwaitingReplyItem[]; tasks: BackgroundWorker[] }>();
  for (const item of items) {
    const id = item.recipientAgentId;
    if (!id) continue;
    const group = groups.get(id);
    if (group) group.requests.push(item);
    else groups.set(id, { requests: [item], tasks: [] });
  }
  const standalone = workers.filter((worker) => {
    const group = worker.recipientAgentId && groups.get(worker.recipientAgentId);
    if (!group) return true;
    group.tasks.push(worker);
    return false;
  });
  const replies: AwaitingReplyItem[] = [];
  for (const item of items) {
    const group = item.recipientAgentId && groups.get(item.recipientAgentId);
    if (!group) {
      replies.push(item);
      continue;
    }
    if (group.requests[0] !== item) continue;
    group.requests.forEach((request, index) => {
      replies.push({
        ...request,
        continuation: index > 0,
        ...(group.tasks.length && index === group.requests.length - 1 ? { workers: group.tasks } : {}),
      });
    });
  }
  return { workers: standalone, replies };
}

const MARK_STATE: Record<AwaitingReplyState, TaskMarkState> = {
  asked: "pending",
  working: "active",
  replied: "done",
  failed: "failed",
};

const STATE_LABEL = {
  asked: "chat.awaiting.state.asked",
  working: "chat.awaiting.state.working",
  replied: "chat.awaiting.state.replied",
  failed: "chat.awaiting.state.failed",
} as const;

const WORKER_STATE_LABEL = {
  waiting: "common.chatActivity.needsYou",
  running: "chat.workers.running",
  queued: "conversation.tasks.state.queued",
  completed: "chat.subagents.state.completed",
  failed: "chat.subagents.state.failed",
  stopped: "chat.subagents.state.stopped",
} as const satisfies Record<BackgroundWorkerState, AppTextKey>;

const isWorkerActive = ({ state }: BackgroundWorker) =>
  state === "waiting" || state === "running" || state === "queued";

/**
 * The block above the composer while an agent waits for other agents: one row for each agent it
 * asked, with the state of the answer. For a single pending reply, it collapses into a compact
 * strip without a separate header row; for two or more replies (or settled/collapsed states), it
 * shows the header row above the list.
 */
export function AwaitingReplies(props: AwaitingReplyListProps) {
  return (
    <Show when={props.items.length > 0}>
      <AwaitingReplyList {...props} />
    </Show>
  );
}

function AwaitingReplyList(props: AwaitingReplyListProps) {
  const { t, format } = useText();
  const panelId = createUniqueId();
  const playState = createTaskListPlayState();
  const [open, setOpen] = createSignal(untrack(() => props.defaultOpen ?? true));
  const [now, setNow] = createSignal(Date.now());
  const total = () => props.items.length;
  const done = () => props.items.filter((item) => item.state === "replied").length;
  const failed = () => props.items.filter((item) => item.state === "failed").length;
  // Every agent replied or failed, so nothing more comes for these rows.
  const settled = () => props.items.every((item) => item.state === "replied" || item.state === "failed");
  // A failed row never counts as done, so a settled list with a failure names it in the header.
  const allFailed = () => settled() && failed() === total();
  const someFailed = () => settled() && failed() > 0 && !allFailed();
  const singleWorker = (item: AwaitingReplyItem): BackgroundWorker | undefined =>
    !item.continuation && item.workers?.length === 1 ? item.workers[0] : undefined;
  const hasActiveMergedWorker = createMemo(() =>
    props.items.some((item) => {
      const worker = singleWorker(item);
      return Boolean(worker && isWorkerActive(worker) && !worker.stale);
    }),
  );
  createEffect(
    () => hasActiveMergedWorker(),
    (ticks) => {
      if (!ticks) return;
      setNow(Date.now());
      const clock = window.setInterval(() => setNow(Date.now()), 1_000);
      return () => window.clearInterval(clock);
    },
  );
  // Hide the "Waiting for replies 0/1" header row when only one active reply is pending.
  const singleStrip = () => {
    if (props.items.length !== 1 || settled() || !open()) return false;
    const only = props.items[0];
    return !(only?.workers && only.workers.length > 1);
  };
  const title = () => {
    if (allFailed()) return props.failedTitle ?? t("chat.awaiting.titleFailed");
    if (someFailed()) return t("chat.awaiting.titlePartial", { failed: failed() });
    return props.title ?? t("chat.awaiting.title");
  };
  const summary = () =>
    settled() && failed() > 0
      ? t("chat.awaiting.summaryFailed", { failed: failed(), total: total() })
      : t("chat.awaiting.summary", { done: done(), total: total() });
  // Nothing replied and nothing will, so "0/1" would say that an answer is still due.
  const count = () => (allFailed() ? "" : t("chat.awaiting.count", { done: done(), total: total() }));
  // A wait comes before work, because the work cannot go on until the wait ends.
  const active = () => {
    const waiting = props.items.find((entry) => entry.wait);
    if (waiting?.wait) {
      const key = waiting.wait.kind === "waiting" ? "chat.awaiting.needsYou" : "chat.awaiting.limited";
      return { id: waiting.id, label: t(key, { name: waiting.name }) };
    }
    const item = props.items.find((entry) => entry.state === "working");
    return item && { id: item.id, label: t("chat.awaiting.working", { name: item.name }) };
  };
  const markState = (item: AwaitingReplyItem): TaskMarkState => (item.wait ? "pending" : MARK_STATE[item.state]);
  const stateLabel = (item: AwaitingReplyItem): string => {
    const wait = item.wait;
    if (wait?.kind === "waiting") return t(SIDEBAR_WAIT_TITLE[wait.reason]);
    if (wait?.kind === "limited") {
      const reset = sidebarUsageResetTime(wait.resetsAt, format);
      return reset ? t("sidebar.state.usageLimitResets", { reset }) : t("sidebar.state.usageLimit");
    }
    return t(STATE_LABEL[item.state]);
  };
  const workerDetail = (worker: BackgroundWorker): string => {
    if (worker.state === "waiting")
      return t(worker.wait ? SIDEBAR_WAIT_ACTION[worker.wait] : WORKER_STATE_LABEL.waiting);
    if (worker.state === "running") return worker.activity || t(WORKER_STATE_LABEL.running);
    const state = t(WORKER_STATE_LABEL[worker.state]);
    return worker.state === "failed" && worker.activity ? `${state}: ${worker.activity}` : state;
  };
  const elapsed = (start: number) => {
    const seconds = start > 0 ? Math.max(0, Math.floor((now() - start) / 1_000)) : 0;
    const unit = (value: number, name: "day" | "hour" | "minute" | "second") =>
      format.number(value, { style: "unit", unit: name, unitDisplay: "narrow" });
    if (seconds >= 86_400) return unit(Math.floor(seconds / 86_400), "day");
    if (seconds >= 3_600)
      return `${unit(Math.floor(seconds / 3_600), "hour")} ${unit(Math.floor((seconds % 3_600) / 60), "minute")}`;
    return seconds >= 60 ? unit(Math.floor(seconds / 60), "minute") : unit(seconds, "second");
  };
  /** The question or the command of a wait, else the line the row has. */
  const preview = (item: AwaitingReplyItem): string | undefined =>
    (item.wait?.kind === "waiting" ? item.wait.detail : null) ?? item.preview ?? item.taskTitle;
  const openAction = (item: AwaitingReplyItem) => {
    const wait = item.wait;
    const agentId = item.agent?.id;
    const openChat = props.onOpenAgent;
    if (wait?.kind !== "waiting" || !agentId || !openChat) return undefined;
    return { label: t(SIDEBAR_WAIT_ACTION[wait.reason]), run: () => openChat(agentId) };
  };
  const steerAction = (item: AwaitingReplyItem) => {
    const deliveryId = item.deliveryId;
    const steer = props.onSteer;
    if (item.state !== "replied" || !deliveryId || !steer) return undefined;
    return () => steer(deliveryId);
  };
  const stopAction = (item: AwaitingReplyItem) => {
    const stop = props.onStop;
    if ((item.state !== "asked" && item.state !== "working") || !stop) return undefined;
    return () => stop(item.id);
  };
  const renderActions = (item: () => AwaitingReplyItem, rowId: string) => (
    <>
      <Show when={openAction(item())}>
        {(action) => (
          <Button
            id={`${rowId}-open`}
            size="xs"
            variant="secondary"
            class="awaiting-replies-open"
            aria-labelledby={`${rowId}-open ${rowId}-name`}
            onClick={() => action().run()}
          >
            {action().label}
          </Button>
        )}
      </Show>
      <Show when={steerAction(item())}>
        {(steer) => (
          <Button
            id={`${rowId}-steer`}
            size="xs"
            variant="secondary"
            class="awaiting-replies-steer"
            aria-labelledby={`${rowId}-steer ${rowId}-name`}
            onClick={() => steer()()}
          >
            {t("queue.item.steer")}
          </Button>
        )}
      </Show>
      <Show when={stopAction(item())}>
        {(stop) => (
          <Button
            id={`${rowId}-stop`}
            size="xs"
            variant="secondary"
            class="awaiting-replies-stop"
            aria-labelledby={`${rowId}-stop ${rowId}-name`}
            onClick={() => stop()()}
          >
            {t("chat.awaiting.stop")}
          </Button>
        )}
      </Show>
    </>
  );
  return (
    <section
      style={{ "--task-list-play-state": playState() }}
      class={["task-list", "awaiting-replies", props.class]}
      data-open={open() ? "" : undefined}
      data-single-strip={singleStrip() ? "" : undefined}
    >
      <Show when={!singleStrip()}>
        <div class="awaiting-replies-bar">
          <TaskListHeader
            open={open()}
            onToggle={() => setOpen((value) => !value)}
            panelId={panelId}
            done={done()}
            total={total()}
            title={title()}
            active={active()}
            summary={summary()}
            count={count()}
          />
          <Show when={settled() && props.onDismiss}>
            {(dismiss) => (
              <IconButton
                class="awaiting-replies-dismiss"
                label={t("chat.awaiting.dismiss")}
                variant="ghost"
                size="icon-xs"
                data-cuelume-tap="close"
                onClick={() => dismiss()()}
              >
                <X aria-hidden="true" />
              </IconButton>
            )}
          </Show>
        </div>
      </Show>
      <div id={panelId} class="task-list-panel" inert={open() ? undefined : true}>
        <ol class="task-list-items">
          <For each={props.items} keyed={(item) => item.id}>
            {(item, index) => {
              // Two rows can have the same action word, so the button also names the agent.
              const rowId = createUniqueId();
              const worker = () => singleWorker(item());
              const merged = () => Boolean(worker()) || singleStrip();
              return (
                <Show
                  when={merged()}
                  fallback={
                    <li
                      class="task-list-item awaiting-replies-item"
                      data-workers={item().workers ? "" : undefined}
                      data-state={markState(item())}
                      data-wait={item().wait ? "" : undefined}
                      style={{ "--task-list-index": index() }}
                    >
                      <Show when={!item().continuation}>
                        <AgentAvatar
                          agent={item().agent}
                          seed={item().agent ? undefined : item().name}
                          class="awaiting-replies-avatar"
                        />
                      </Show>
                      <span class="awaiting-replies-text">
                        <span id={`${rowId}-name`} class={item().continuation ? "sr-only" : "awaiting-replies-name"}>
                          {item().name}
                        </span>
                        <Show when={preview(item())}>
                          {(text) => <span class="awaiting-replies-preview">{text()}</span>}
                        </Show>
                      </span>
                      <span class="awaiting-replies-state">
                        <Show when={item().detail}>
                          {(detail) => <span class="awaiting-replies-detail">{detail()}</span>}
                        </Show>
                        <span class="awaiting-replies-state-label">{stateLabel(item())}</span>
                        <span class="task-list-item-mark" aria-hidden="true">
                          <TaskMark state={markState(item())} />
                        </span>
                      </span>
                      {renderActions(item, rowId)}
                      <Show when={item().workers}>{(workers) => <BackgroundWorkers items={workers()} embedded />}</Show>
                    </li>
                  }
                >
                  {(() => {
                    const step = () => worker()?.step ?? 0;
                    const stepTotal = () => worker()?.total ?? 0;
                    const hasStep = () => worker()?.state === "running" && step() > 0 && step() <= stepTotal();
                    const topTitle = () => worker()?.title ?? preview(item()) ?? item().name;
                    const showAgentInMeta = () => Boolean(worker() || preview(item()));
                    const statusText = () => {
                      if (item().wait) return stateLabel(item());
                      const activeWorker = worker();
                      if (activeWorker) return workerDetail(activeWorker);
                      return stateLabel(item());
                    };
                    const stripBody = () => (
                      <span class="awaiting-replies-strip-body">
                        <span class="awaiting-replies-strip-title">{topTitle()}</span>
                        <span class="awaiting-replies-strip-meta">
                          <span class="awaiting-replies-strip-mark" aria-hidden="true">
                            <TaskMark state={markState(item())} />
                          </span>
                          <Show when={showAgentInMeta()}>
                            <span id={`${rowId}-name`} class="awaiting-replies-strip-agent">
                              {item().name}
                            </span>
                            <span class="awaiting-replies-strip-dot" aria-hidden="true">
                              ·
                            </span>
                          </Show>
                          <Show when={!showAgentInMeta()}>
                            <span id={`${rowId}-name`} class="sr-only">
                              {item().name}
                            </span>
                          </Show>
                          <span
                            class={
                              item().wait || item().state === "failed"
                                ? "awaiting-replies-state-label"
                                : "awaiting-replies-strip-activity"
                            }
                          >
                            {statusText()}
                          </span>
                          <Show when={hasStep()}>
                            <span class="awaiting-replies-strip-dot" aria-hidden="true">
                              ·
                            </span>
                            <span class="awaiting-replies-strip-step">{`${step()}/${stepTotal()}`}</span>
                          </Show>
                          <Show when={item().detail}>
                            {(detail) => (
                              <>
                                <span class="awaiting-replies-strip-dot" aria-hidden="true">
                                  ·
                                </span>
                                <span class="awaiting-replies-detail">{detail()}</span>
                              </>
                            )}
                          </Show>
                        </span>
                      </span>
                    );
                    return (
                      <li
                        class="task-list-item awaiting-replies-item awaiting-replies-strip"
                        data-workers={worker() ? "" : undefined}
                        data-state={markState(item())}
                        data-wait={item().wait ? "" : undefined}
                        style={{ "--task-list-index": index() }}
                      >
                        <AgentAvatar
                          agent={item().agent}
                          seed={item().agent ? undefined : item().name}
                          class="awaiting-replies-avatar"
                        />
                        <Show when={worker()} fallback={<div class="awaiting-replies-strip-main">{stripBody()}</div>}>
                          {(activeWorker) => (
                            <Button
                              variant="ghost"
                              class="awaiting-replies-strip-trigger"
                              title={`${activeWorker().title} · ${statusText()}`}
                              onClick={() => activeWorker().onOpen()}
                            >
                              {stripBody()}
                            </Button>
                          )}
                        </Show>
                        <span class="awaiting-replies-strip-right">
                          <Show when={hasStep()}>
                            <span class="awaiting-replies-meter" aria-hidden="true">
                              <For each={Array.from({ length: Math.min(stepTotal(), 16) }, (_, i) => i)}>
                                {(i) => (
                                  <span
                                    data-filled={
                                      i < Math.ceil((step() * Math.min(stepTotal(), 16)) / stepTotal()) ? "" : undefined
                                    }
                                  />
                                )}
                              </For>
                            </span>
                          </Show>
                          <Show
                            when={(() => {
                              const activeWorker = worker();
                              return activeWorker && isWorkerActive(activeWorker) && !activeWorker.stale
                                ? activeWorker
                                : undefined;
                            })()}
                          >
                            {(activeWorker) => (
                              <span class="awaiting-replies-strip-time">
                                {elapsed(Date.parse(activeWorker().since) || 0)}
                              </span>
                            )}
                          </Show>
                          {renderActions(item, rowId)}
                          <Show when={singleStrip()}>
                            <IconButton
                              class="awaiting-replies-collapse"
                              label={title()}
                              variant="ghost"
                              size="icon-xs"
                              aria-expanded="true"
                              aria-controls={panelId}
                              data-cuelume-tap="close"
                              onClick={() => setOpen(false)}
                            >
                              <ChevronDown class="task-list-chevron" aria-hidden="true" />
                            </IconButton>
                          </Show>
                        </span>
                      </li>
                    );
                  })()}
                </Show>
              );
            }}
          </For>
        </ol>
      </div>
    </section>
  );
}
