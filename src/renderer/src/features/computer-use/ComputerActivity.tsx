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
import type { ComputerActivity, ComputerActivityEntry } from "./computer-activity";

function ActivityIcon(props: { kind: ComputerActivityEntry["kind"] }) {
  return (
    <Show when={props.kind === "chat"} fallback={<MousePointer2 aria-hidden="true" />}>
      <MessageSquare aria-hidden="true" />
    </Show>
  );
}

/** One row for each server that acts on this computer, at the foot of the open sidebar. */
export function ComputerActivityRows(props: { activity: ComputerActivity }) {
  const { t } = useText();
  return (
    <Show when={props.activity.entries().length > 0}>
      <div class="computer-activity-rows">
        <For each={props.activity.entries()} keyed={(entry) => entry.key}>
          {(entry) => (
            <div class="computer-activity-row" data-busy={entry().busy ? "" : undefined}>
              <ActivityIcon kind={entry().kind} />
              <span class="computer-activity-text" role="status">
                <span class="computer-activity-server" title={entry().serverName}>
                  {entry().serverName}
                </span>
                <span class="computer-activity-what">{props.activity.describe(entry())}</span>
              </span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                aria-label={t("computerUse.runner.stopServer", { server: entry().serverName })}
                loading={props.activity.isStopping(entry().key)}
                onClick={() => void props.activity.stop(entry())}
              >
                {t("computerUse.activity.stop")}
              </Button>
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
  const line = (entry: ComputerActivityEntry) => `${entry.serverName}: ${props.activity.describe(entry)}`;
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
            <ActivityIcon kind={entries().some((entry) => entry.kind === "control") ? "control" : "chat"} />
          </DropdownMenu.Trigger>
        </MotionTooltip>
        <DropdownMenu.Portal>
          <DropdownMenu.Content class="computer-activity-menu">
            <For each={entries()} keyed={(entry) => entry.key}>
              {(entry) => (
                <>
                  <p class="computer-activity-menu-heading">{line(entry())}</p>
                  <DropdownMenu.Item
                    class="ui-action-menu-danger"
                    disabled={props.activity.isStopping(entry().key)}
                    onSelect={() => void props.activity.stop(entry())}
                  >
                    <Square aria-hidden="true" />
                    {t("computerUse.runner.stopServer", { server: entry().serverName })}
                  </DropdownMenu.Item>
                </>
              )}
            </For>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </Show>
  );
}
