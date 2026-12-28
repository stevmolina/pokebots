import {
  Button,
  buttonVariants,
  DropdownMenu,
  MessageSquare,
  MotionTooltip,
  MousePointer2,
  Square,
} from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createSignal, For, Show } from "solid-js";
import type { ComputerActivity, ComputerActivityEntry, ComputerActivityKind } from "./computer-activity";

function ActivityIcon(props: { kinds: readonly ComputerActivityKind[] }) {
  return (
    <Show when={props.kinds.includes("control")} fallback={<MessageSquare aria-hidden="true" />}>
      <MousePointer2 aria-hidden="true" />
    </Show>
  );
}

/** Compact one-line rows for bots acting on this computer, at the foot of the open sidebar. */
export function ComputerActivityRows(props: { activity: ComputerActivity }) {
  const { t } = useText();
  return (
    <Show when={props.activity.entries().length > 0}>
      <div class="computer-activity-rows">
        <For each={props.activity.entries()} keyed={(entry) => entry.key}>
          {(entry) => (
            <div
              class="computer-activity-row"
              data-busy={entry().busy ? "" : undefined}
              title={props.activity.tooltip(entry())}
            >
              <ActivityIcon kinds={entry().kinds} />
              <span class="computer-activity-text" role="status">
                <span class="computer-activity-actor">{entry().actorLabel}</span>
                <span class="computer-activity-sep" aria-hidden="true">
                  ·
                </span>
                <span class="computer-activity-what">{props.activity.describe(entry())}</span>
              </span>
              <Show
                when={entry().kinds.length > 1}
                fallback={
                  <MotionTooltip content={t("computerUse.activity.stop")} placement="top">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      class="computer-activity-stop"
                      aria-label={t("computerUse.runner.stopServer", { server: entry().actorLabel })}
                      loading={props.activity.isStopping(entry().key)}
                      onClick={() => void props.activity.stop(entry())}
                    >
                      <Square aria-hidden="true" />
                    </Button>
                  </MotionTooltip>
                }
              >
                <DropdownMenu.Root placement="top-end" gutter={4} modal={false}>
                  <MotionTooltip content={t("computerUse.activity.stop")} placement="top">
                    <DropdownMenu.Trigger
                      class={`${buttonVariants({ variant: "ghost", size: "icon-xs" })} computer-activity-stop`}
                      disabled={props.activity.isStopping(entry().key)}
                      aria-label={t("computerUse.runner.stopServer", { server: entry().actorLabel })}
                    >
                      <Square aria-hidden="true" />
                    </DropdownMenu.Trigger>
                  </MotionTooltip>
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
