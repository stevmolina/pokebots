import {
  Button,
  buttonVariants,
  ChevronDown,
  ChevronUp,
  DropdownMenu,
  Laptop,
  MessageSquare,
  MotionTooltip,
  MousePointer2,
  Popover,
  Server,
  Square,
} from "@pokebots/ui";
import { AgentAvatar } from "@pokebots/ui/features/agents/AgentAvatar";
import { useText } from "@pokebots/ui/text";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import {
  type ComputerActivity,
  type ComputerActivityAvatar,
  type ComputerActivityEntry,
  type ComputerActivityKind,
  summarizeComputerActivity,
} from "./computer-activity";

function ActivityIcon(props: { kinds: readonly ComputerActivityKind[] }) {
  return (
    <Show when={props.kinds.includes("control")} fallback={<MessageSquare aria-hidden="true" />}>
      <MousePointer2 aria-hidden="true" />
    </Show>
  );
}

function ActivityAvatar(props: { avatar: ComputerActivityAvatar | undefined; size: "sm" | "md" }) {
  return (
    <Show
      when={props.avatar}
      fallback={
        <span class={`computer-activity-avatar computer-activity-avatar-${props.size} computer-activity-avatar-server`}>
          <Server aria-hidden="true" />
        </span>
      }
    >
      {(avatar) => (
        <span class={`computer-activity-avatar computer-activity-avatar-${props.size}`}>
          <AgentAvatar agent={avatar()} motion="idle" />
        </span>
      )}
    </Show>
  );
}

/** Single-row live dock bar at the foot of the open sidebar; clicking opens a popover with all sessions. */
export function ComputerActivityRows(props: {
  activity: ComputerActivity;
  isMac?: boolean | undefined;
  resolveAvatar?: ((entry: ComputerActivityEntry) => ComputerActivityAvatar | undefined) | undefined;
  defaultOpen?: boolean | undefined;
}) {
  const { t } = useText();
  const [open, setOpen] = createSignal(Boolean(props.defaultOpen));
  const entries = () => props.activity.entries();
  const summary = createMemo(() => summarizeComputerActivity(entries()));
  const stackedEntries = createMemo(() => entries().slice(0, 3));

  createEffect(
    () => entries().length === 0,
    (empty) => {
      if (empty && open()) setOpen(false);
    },
  );

  const barLabel = () =>
    t(props.isMac ? "computerUse.activity.usingThisMac" : "computerUse.activity.usingThisComputer", {
      count: summary().totalCount,
    });

  const popoverTitle = () => t(props.isMac ? "computerUse.activity.onThisMac" : "computerUse.activity.onThisComputer");

  return (
    <Show when={entries().length > 0}>
      <div class="computer-activity-dock">
        <Popover.Root open={open()} onOpenChange={setOpen} placement="top-start" gutter={6} modal={false}>
          <Popover.Trigger
            class="computer-activity-dock-trigger no-drag"
            data-open={open() ? "" : undefined}
            data-busy={summary().anyBusy ? "" : undefined}
            aria-label={barLabel()}
          >
            <span class="computer-activity-avatar-stack" aria-hidden="true">
              <For each={stackedEntries()} keyed={(entry) => entry.key}>
                {(entry) => <ActivityAvatar avatar={props.resolveAvatar?.(entry())} size="sm" />}
              </For>
            </span>
            <span class="computer-activity-dock-label" role="status">
              {barLabel()}
            </span>
            <Show when={summary().screenCount > 0}>
              <span
                class="computer-activity-dock-live"
                data-busy={summary().busyScreenCount > 0 ? "" : undefined}
                aria-hidden="true"
              >
                <MousePointer2 aria-hidden="true" />
                <span>{summary().busyScreenCount > 0 ? summary().busyScreenCount : summary().screenCount}</span>
              </span>
            </Show>
            <span class="computer-activity-dock-chevron" aria-hidden="true">
              <Show when={open()} fallback={<ChevronUp aria-hidden="true" />}>
                <ChevronDown aria-hidden="true" />
              </Show>
            </span>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content class="ui-popover-menu-surface computer-activity-popover">
              <div class="computer-activity-popover-head">
                <Popover.Title class="computer-activity-popover-title">
                  <Laptop aria-hidden="true" />
                  <span>{popoverTitle()}</span>
                </Popover.Title>
                <Show when={entries().length > 1}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    class="computer-activity-stop-all"
                    loading={props.activity.isStoppingAll()}
                    onClick={() => void props.activity.stopAll()}
                  >
                    {t("computerUse.activity.stopAll")}
                  </Button>
                </Show>
              </div>
              <div class="computer-activity-popover-list">
                <For each={entries()} keyed={(entry) => entry.key}>
                  {(entry) => (
                    <div class="computer-activity-popover-row" title={props.activity.tooltip(entry())}>
                      <ActivityAvatar avatar={props.resolveAvatar?.(entry())} size="md" />
                      <div class="computer-activity-popover-meta">
                        <span class="computer-activity-popover-name">{entry().actorLabel}</span>
                        <span
                          class="computer-activity-popover-status"
                          data-busy={entry().busy ? "" : undefined}
                          role="status"
                        >
                          <ActivityIcon kinds={entry().kinds} />
                          <span>
                            {`${props.activity.describe(entry())} · ${t(
                              entry().busy ? "computerUse.activity.active" : "computerUse.activity.connected",
                            )}`}
                          </span>
                        </span>
                      </div>
                      <Show
                        when={entry().kinds.length > 1}
                        fallback={
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            class="computer-activity-stop-pill"
                            aria-label={t("computerUse.runner.stopServer", { server: entry().actorLabel })}
                            loading={props.activity.isStopping(entry().key)}
                            onClick={() => void props.activity.stop(entry())}
                          >
                            {t("computerUse.activity.stop")}
                          </Button>
                        }
                      >
                        <DropdownMenu.Root placement="top-end" gutter={4} modal={false}>
                          <DropdownMenu.Trigger
                            class={`${buttonVariants({ variant: "ghost", size: "xs" })} computer-activity-stop-pill`}
                            disabled={props.activity.isStopping(entry().key)}
                            aria-label={t("computerUse.runner.stopServer", { server: entry().actorLabel })}
                          >
                            {t("computerUse.activity.stop")}
                          </DropdownMenu.Trigger>
                          <DropdownMenu.Portal>
                            <DropdownMenu.Content class="computer-activity-menu">
                              <DropdownMenu.Item onSelect={() => void props.activity.stop(entry(), "control")}>
                                <MousePointer2 aria-hidden="true" />
                                {t("computerUse.activity.stopScreen")}
                              </DropdownMenu.Item>
                              <DropdownMenu.Item onSelect={() => void props.activity.stop(entry(), "chat")}>
                                <MessageSquare aria-hidden="true" />
                                {t("computerUse.activity.stopChat")}
                              </DropdownMenu.Item>
                              <DropdownMenu.Item
                                class="ui-action-menu-danger"
                                onSelect={() => void props.activity.stop(entry())}
                              >
                                <Square aria-hidden="true" />
                                {t("computerUse.activity.stopBoth")}
                              </DropdownMenu.Item>
                            </DropdownMenu.Content>
                          </DropdownMenu.Portal>
                        </DropdownMenu.Root>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>
    </Show>
  );
}

/** The same activity as one icon in the header, for a window whose sidebar is closed or missing. */
export function ComputerActivityButton(props: { activity: ComputerActivity }) {
  const { t } = useText();
  const [open, setOpen] = createSignal(false);
  const entries = () => props.activity.entries();
  const line = (entry: ComputerActivityEntry) => `${entry.actorLabel} · ${props.activity.describe(entry)}`;
  const label = () => entries().map(line).join(", ");
  return (
    <Show when={entries().length > 0}>
      <DropdownMenu.Root placement="bottom-start" gutter={6} modal={false} onOpenChange={setOpen}>
        <MotionTooltip content={label()} placement="bottom" suppressed={open()}>
          <DropdownMenu.Trigger
            class={`${buttonVariants({ variant: "ghost", size: "icon-sm" })} computer-activity-button no-drag`}
            data-busy={entries().some((entry) => entry.busy) ? "" : undefined}
            aria-label={label()}
          >
            <ActivityIcon kinds={entries().some((entry) => entry.kinds.includes("control")) ? ["control"] : ["chat"]} />
          </DropdownMenu.Trigger>
        </MotionTooltip>
        <DropdownMenu.Portal>
          <DropdownMenu.Content class="computer-activity-menu">
            <For each={entries()} keyed={(entry) => entry.key}>
              {(entry) => (
                <>
                  <p class="computer-activity-menu-heading">{props.activity.tooltip(entry())}</p>
                  <Show
                    when={entry().kinds.length > 1}
                    fallback={
                      <DropdownMenu.Item
                        class="ui-action-menu-danger"
                        disabled={props.activity.isStopping(entry().key)}
                        onSelect={() => void props.activity.stop(entry())}
                      >
                        <Square aria-hidden="true" />
                        {t("computerUse.runner.stopServer", { server: entry().actorLabel })}
                      </DropdownMenu.Item>
                    }
                  >
                    <DropdownMenu.Item
                      disabled={props.activity.isStopping(entry().key)}
                      onSelect={() => void props.activity.stop(entry(), "control")}
                    >
                      <MousePointer2 aria-hidden="true" />
                      {t("computerUse.activity.stopScreen")}
                    </DropdownMenu.Item>
                    <DropdownMenu.Item
                      disabled={props.activity.isStopping(entry().key)}
                      onSelect={() => void props.activity.stop(entry(), "chat")}
                    >
                      <MessageSquare aria-hidden="true" />
                      {t("computerUse.activity.stopChat")}
                    </DropdownMenu.Item>
                    <DropdownMenu.Item
                      class="ui-action-menu-danger"
                      disabled={props.activity.isStopping(entry().key)}
                      onSelect={() => void props.activity.stop(entry())}
                    >
                      <Square aria-hidden="true" />
                      {t("computerUse.activity.stopBoth")}
                    </DropdownMenu.Item>
                  </Show>
                </>
              )}
            </For>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </Show>
  );
}
