import type { AppTextKey } from "@pokebots/i18n";
import { Button, Popover, Spinner } from "@pokebots/ui";
import { createMemo, createSignal, For, Show } from "solid-js";
import { useText } from "../../text";

/**
 * What one row of the Updates list shows.
 *
 * - `available`: a new version can be installed; the action starts it.
 * - `preparing`: the update downloads or builds; no action.
 * - `ready`: a checked build waits; the action restarts to install it.
 * - `installing`: the restart or the server update runs; no action.
 * - `waiting`: the approved install waits for work to finish.
 * - `restartRequired`: the app did not answer the installer. Retry checks the same build.
 * - `failed`: the last try failed; the action tries again.
 * - `retrying`: the last try failed on the network and tries again on its own; the action tries now.
 * - `updating`: a server updates; the action shows its progress.
 * - `current`: up to date; no action.
 */
export type SidebarUpdateState =
  | "available"
  | "preparing"
  | "ready"
  | "installing"
  | "waiting"
  | "restartRequired"
  | "failed"
  | "retrying"
  | "updating"
  | "current";

export interface SidebarUpdateItem {
  id: string;
  name: string;
  state: SidebarUpdateState;
  /** The full reason of a failure. The row shows a short status; this is its title and spoken text. */
  detail?: string | null | undefined;
  /** Download progress, 0 to 100, while `preparing`. */
  progress?: number | null | undefined;
  /**
   * The action of the row. Absent when the user cannot act: the host manages the update, the role
   * does not allow it, or nothing waits. Each server keeps its own dialog, so its permission,
   * confirmation and reconnect rules stay where they are.
   */
  onAction?: ((button: HTMLButtonElement) => Promise<void> | void) | undefined;
}

const STATUS_KEY = {
  available: "sidebar.updates.status.available",
  preparing: "sidebar.updates.status.preparing",
  ready: "sidebar.updates.status.ready",
  installing: "sidebar.updates.status.installing",
  waiting: "status.update.waitingForWork",
  restartRequired: "error.update.restartRequired",
  failed: "sidebar.updates.status.failed",
  retrying: "sidebar.updates.status.retrying",
  updating: "sidebar.updates.status.updating",
  current: "sidebar.updates.status.current",
} as const satisfies Record<SidebarUpdateState, AppTextKey>;

const ACTION_KEY: Partial<Record<SidebarUpdateState, AppTextKey>> = {
  available: "sidebar.updates.action.update",
  ready: "sidebar.updates.action.restart",
  failed: "sidebar.updates.action.retry",
  restartRequired: "sidebar.updates.action.retry",
  retrying: "sidebar.updates.action.retry",
  updating: "sidebar.updates.action.show",
};

const BUSY_STATES = new Set<SidebarUpdateState>(["preparing", "installing"]);

/** True when the row asks for attention, so it counts in the badge. */
function pending(item: SidebarUpdateItem): boolean {
  return item.state !== "current";
}

function UpdateRow(props: { item: SidebarUpdateItem }) {
  const { t } = useText();
  const [acting, setActing] = createSignal(false);
  const status = () => {
    const progress = props.item.progress;
    if (props.item.state === "preparing" && progress !== null && progress !== undefined)
      return t("sidebar.updates.status.downloading", { percent: Math.round(Math.min(100, Math.max(0, progress))) });
    return t(STATUS_KEY[props.item.state]);
  };
  const actionKey = () => ACTION_KEY[props.item.state];
  const busy = () => acting() || BUSY_STATES.has(props.item.state);

  async function act(button: HTMLButtonElement): Promise<void> {
    if (acting()) return;
    setActing(true);
    try {
      await props.item.onAction?.(button);
    } finally {
      setActing(false);
    }
  }

  return (
    <li class="sidebar-updates-row" data-state={props.item.state}>
      <span class="sidebar-updates-row-copy">
        <span class="sidebar-updates-row-name" dir="auto">
          {props.item.name}
        </span>
        <span class="sidebar-updates-row-status" title={props.item.detail ?? undefined}>
          {status()}
        </span>
        <Show when={props.item.detail}>{(detail) => <span class="sr-only">{detail()}</span>}</Show>
      </span>
      <span class="sidebar-updates-row-end">
        <Show
          when={!busy() && actionKey() && props.item.onAction ? actionKey() : undefined}
          fallback={
            <Show when={busy()}>
              <Spinner size="sm" aria-hidden="true" />
            </Show>
          }
        >
          {(key) => (
            <Button
              type="button"
              size="xs"
              variant="secondary"
              class="sidebar-updates-action"
              aria-label={t("sidebar.updates.actionLabel", { action: t(key()), name: props.item.name })}
              onClick={(event: MouseEvent & { currentTarget: HTMLButtonElement }) => void act(event.currentTarget)}
            >
              {t(key())}
            </Button>
          )}
        </Show>
      </span>
    </li>
  );
}

/**
 * The one Updates row above the profile in the sidebar: the plain word "Updates" and a blue dot. It
 * opens a short list on the menu surface: this app first, then each server that needs attention, and
 * one muted line for the servers that are up to date. It hides when everything is up to date.
 */
export function SidebarUpdates(props: { app: SidebarUpdateItem | null; servers: readonly SidebarUpdateItem[] }) {
  const { t } = useText();
  const [open, setOpen] = createSignal(false);
  let trigger: HTMLButtonElement | undefined;
  const count = createMemo(() => (props.app && pending(props.app) ? 1 : 0) + props.servers.filter(pending).length);
  const pendingServers = createMemo(() => props.servers.filter(pending));
  const currentServers = createMemo(() => props.servers.length - pendingServers().length);

  return (
    <Show when={count() > 0}>
      <div class="sidebar-updates">
        <Popover.Root
          open={open()}
          onOpenChange={setOpen}
          anchorRef={() => trigger}
          placement="top"
          gutter={8}
          sameWidth
          modal={false}
        >
          <Popover.Trigger
            ref={(element: HTMLButtonElement) => {
              trigger = element;
            }}
            class="sidebar-updates-trigger no-drag"
            aria-label={t("sidebar.updates.open", { count: count() })}
          >
            <span class="sidebar-updates-trigger-label">{t("sidebar.updates.title")}</span>
            <span class="sidebar-updates-dot" aria-hidden="true" />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content class="sidebar-updates-panel" aria-label={t("sidebar.updates.title")}>
              <Show when={props.app}>
                {(app) => (
                  <ul class="sidebar-updates-list">
                    <UpdateRow item={app()} />
                  </ul>
                )}
              </Show>
              <Show when={props.servers.length > 0}>
                <p class="sidebar-updates-group ui-group-label">{t("sidebar.updates.servers")}</p>
                <ul class="sidebar-updates-list">
                  <For each={pendingServers()} keyed={(server) => server.id}>
                    {(server) => <UpdateRow item={server()} />}
                  </For>
                </ul>
                <Show when={currentServers() > 0}>
                  <p class="sidebar-updates-current">{t("sidebar.updates.upToDate", { count: currentServers() })}</p>
                </Show>
              </Show>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      </div>
    </Show>
  );
}
