import type { AppTextKey } from "@pokebots/i18n";
import { ArrowLeft, Button, ChevronRight, CircleFadingArrowUp, MotionTooltip, Popover, Spinner } from "@pokebots/ui";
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
 * - `scheduled`: a server holds a ready update for a quiet time; the action starts it now.
 * - `updating`: a server updates; the row names the step, and the action shows its progress.
 * - `restarting`: the server restarts into an update and is away for a moment.
 * - `refused`: the server does not take updates from here; no action.
 * - `denied`: the user's role does not allow the update; no action.
 * - `offline`: the server cannot be reached and updates when it reconnects; no action.
 * - `updated`: the server installed the update in this session; no action.
 * - `current`: up to date; no action.
 * - `listed`: nothing is known of its update, and the row is there for the runners below it; no action.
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
  | "scheduled"
  | "updating"
  | "restarting"
  | "refused"
  | "denied"
  | "offline"
  | "updated"
  | "current"
  | "listed";

export interface SidebarUpdateItem {
  id: string;
  name: string;
  state: SidebarUpdateState;
  /** The full reason of a failure. The row shows a short status; this is its title and spoken text. */
  detail?: string | null | undefined;
  /** Download progress, 0 to 100, while `preparing` or `updating`. */
  progress?: number | null | undefined;
  /** The step of an `updating` server, when its host says it. */
  step?: "download" | "prepare" | "backup" | "restart" | "check" | null | undefined;
  /** The seconds until a `restarting` server is back, when its host said how long it takes. */
  secondsLeft?: number | null | undefined;
  /**
   * The action of the row in Details. Absent when the user cannot act: the host manages the update,
   * the role does not allow it, or nothing waits. Each server keeps its own dialog, so its
   * permission, confirmation and reconnect rules stay where they are.
   */
  onAction?: ((button: HTMLButtonElement) => Promise<void> | void) | undefined;
  /** The headless runners that work for this server, directly below it. */
  runners?: readonly SidebarRunnerItem[] | undefined;
}

/** A program without a window on another computer. It runs work for the server that it is listed below. */
export interface SidebarRunnerItem extends Omit<SidebarUpdateItem, "runners"> {
  /** A more exact status than the one of `state`. */
  statusKey?: AppTextKey | undefined;
  /** Why it failed, or why it cannot update from here. */
  noteKey?: AppTextKey | undefined;
  /** The row does not ask for attention. */
  quiet?: boolean | undefined;
}

export interface SidebarUpdatesModel {
  app: SidebarUpdateItem | null;
  servers: readonly SidebarUpdateItem[];
  /**
   * Runs every actionable pending update at once, and asks the servers of `updateAllNames`.
   * Absent when nothing can be started from Update all.
   */
  onUpdateAll?: ((button: HTMLButtonElement) => Promise<void> | void) | undefined;
  /** Number of pending targets that `onUpdateAll` starts. Defaults to the actionable items count. */
  actionableCount?: number | undefined;
  /** The servers that `onUpdateAll` also asks for a new version, so the button names them before the click. */
  updateAllNames?: readonly string[] | undefined;
  /** The user opened the list. */
  onOpen?: (() => void) | undefined;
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
  scheduled: "sidebar.updates.status.scheduled",
  updating: "sidebar.updates.status.updating",
  restarting: "sidebar.updates.status.restarting",
  refused: "sidebar.updates.status.refused",
  denied: "sidebar.updates.status.denied",
  offline: "sidebar.updates.status.offline",
  updated: "sidebar.updates.status.updated",
  current: "sidebar.updates.status.current",
} as const satisfies Record<Exclude<SidebarUpdateState, "listed">, AppTextKey>;

const ACTION_KEY: Partial<Record<SidebarUpdateState, AppTextKey>> = {
  available: "sidebar.updates.action.update",
  ready: "sidebar.updates.action.restart",
  failed: "sidebar.updates.action.retry",
  restartRequired: "sidebar.updates.action.retry",
  retrying: "sidebar.updates.action.retry",
  scheduled: "sidebar.updates.action.update",
  updating: "sidebar.updates.action.show",
  restarting: "sidebar.updates.action.show",
};

const STEP_KEY = {
  download: "sidebar.updates.step.download",
  prepare: "sidebar.updates.step.prepare",
  backup: "sidebar.updates.step.backup",
  restart: "sidebar.updates.step.restart",
  check: "sidebar.updates.step.check",
} as const satisfies Record<NonNullable<SidebarUpdateItem["step"]>, AppTextKey>;

/** The states that no action can change from here. */
const BLOCKED_STATES = new Set<SidebarUpdateState>(["refused", "denied"]);
const BUSY_STATES = new Set<SidebarUpdateState>(["preparing", "installing"]);
const RUNNING_STATES = new Set<SidebarUpdateState>(["preparing", "installing", "updating", "restarting"]);
const FAILURE_STATES = new Set<SidebarUpdateState>(["failed", "retrying", "restartRequired"]);
const ACTIONABLE_STATES = new Set<SidebarUpdateState>([
  "available",
  "ready",
  "failed",
  "retrying",
  "restartRequired",
  "scheduled",
]);

/** True when a target can be started or retried from Update all. */
export function isActionableUpdateState(state: SidebarUpdateState): boolean {
  return ACTIONABLE_STATES.has(state);
}

const hasRunners = (server: SidebarUpdateItem) => (server.runners?.length ?? 0) > 0;

/** True when the row asks for attention, so it counts in the badge. */
function pending(item: SidebarRunnerItem): boolean {
  return item.state !== "current" && item.state !== "updated" && item.state !== "listed" && !item.quiet;
}

/** `runnerOf`: the item is a runner of the server with this name. */
function UpdateRow(props: { item: SidebarRunnerItem; runnerOf?: string }) {
  const { t } = useText();
  const [acting, setActing] = createSignal(false);
  const status = () => {
    const { state, step, progress, secondsLeft, statusKey } = props.item;
    if (state === "listed") return null;
    if (statusKey) return t(statusKey);
    const downloading = state === "preparing" || (state === "updating" && step === "download");
    if (downloading && progress !== null && progress !== undefined)
      return t("sidebar.updates.status.downloading", { percent: Math.round(Math.min(100, Math.max(0, progress))) });
    if (state === "updating" && step) return t(STEP_KEY[step]);
    if (state === "restarting" && secondsLeft !== null && secondsLeft !== undefined)
      return t("sidebar.updates.status.restartingLeft", { seconds: secondsLeft });
    return t(STATUS_KEY[state]);
  };
  const actionKey = () => ACTION_KEY[props.item.state];
  // A runner has no dialog to show, so its row turns while the update runs.
  const busy = () =>
    acting() ||
    BUSY_STATES.has(props.item.state) ||
    (props.runnerOf !== undefined && RUNNING_STATES.has(props.item.state));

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
    <li
      class="sidebar-updates-row"
      data-state={props.item.state}
      data-runner={props.runnerOf === undefined ? undefined : ""}
    >
      <span class="sidebar-updates-row-copy">
        <span class="sidebar-updates-row-name" dir="auto">
          {props.item.name}
        </span>
        <Show when={props.runnerOf}>
          {(server) => (
            <span class="sidebar-updates-row-server" dir="auto">
              {t("sidebar.updates.runner.server", { server: server() })}
            </span>
          )}
        </Show>
        <Show when={status()}>
          {(text) => (
            <span class="sidebar-updates-row-status" title={props.item.detail ?? undefined}>
              {text()}
            </span>
          )}
        </Show>
        <Show when={props.item.noteKey}>{(key) => <span class="sidebar-updates-row-note">{t(key())}</span>}</Show>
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
              variant="ghost"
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
 * Minimalist icon trigger beside Connect apps in the sidebar footer (and in the phone web bar).
 * Opens a quiet 2-row menu: one primary Update all row with target names tucked underneath, plus
 * a quiet Details row for per-target status and actions. Hides when everything is up to date, except
 * while a server has runners: then the list also answers "which runners do I have".
 */
export function SidebarUpdates(
  props: SidebarUpdatesModel & {
    class?: string | undefined;
    placement?: "top-end" | "top-start" | undefined;
    defaultOpen?: boolean;
  },
) {
  const { t, format } = useText();
  const [open, setOpen] = createSignal(props.defaultOpen === true);
  const [details, setDetails] = createSignal(false);
  const [updatingAll, setUpdatingAll] = createSignal(false);
  let trigger: HTMLButtonElement | undefined;

  const pendingItems = createMemo((): SidebarRunnerItem[] =>
    [
      ...(props.app ? [props.app] : []),
      ...props.servers.flatMap((server): SidebarRunnerItem[] => [server, ...(server.runners ?? [])]),
    ].filter(pending),
  );
  const count = () => pendingItems().length;
  /** The servers with their own line. The others are up to date, and one line counts them. */
  const listedServers = createMemo(() =>
    props.servers.filter((server) => server.state !== "current" || hasRunners(server)),
  );
  const currentServers = createMemo(() => props.servers.length - listedServers().length);

  const actionableItems = createMemo(() =>
    pendingItems().filter((item) => item.onAction && isActionableUpdateState(item.state)),
  );
  const actionableCount = () => props.actionableCount ?? actionableItems().length;
  const allRunning = () => count() > 0 && pendingItems().every((item) => RUNNING_STATES.has(item.state));
  const allWaiting = () => count() > 0 && pendingItems().every((item) => item.state === "waiting");
  const allFailed = () => count() > 0 && pendingItems().every((item) => FAILURE_STATES.has(item.state));
  const hasFailure = () => pendingItems().some((item) => FAILURE_STATES.has(item.state));

  const statusHeading = () => {
    const items = pendingItems();
    const first = items[0];
    if (!first) return t("sidebar.updates.status.updated");
    if (items.every((item) => item.state === "restarting")) return t("sidebar.updates.status.restarting");
    if (items.every((item) => BLOCKED_STATES.has(item.state)))
      return t(first.state === "denied" ? STATUS_KEY.denied : STATUS_KEY.refused);
    if (updatingAll() || allRunning()) {
      const downloading = first.state === "preparing" || (first.state === "updating" && first.step === "download");
      if (items.length === 1 && downloading && first.progress != null) {
        return t("sidebar.updates.status.downloading", {
          percent: Math.round(Math.min(100, Math.max(0, first.progress))),
        });
      }
      return t("sidebar.updates.status.updating");
    }
    if (allWaiting()) return t("status.update.waitingForWork");
    if (items.every((item) => item.state === "scheduled")) return t("sidebar.updates.status.scheduled");
    if (items.every((item) => item.state === "offline")) return t("sidebar.updates.status.offline");
    if (allFailed()) {
      if (items.length === 1 && first?.state === "restartRequired") return t("error.update.restartRequired");
      if (items.length === 1 && first?.state === "retrying") return t("sidebar.updates.status.retrying");
      return t("sidebar.updates.status.failed");
    }
    if (items.length === 1 && first?.state === "ready") return t("sidebar.updates.status.ready");
    return t("sidebar.updates.availableCount", { count: count() });
  };

  const summaryTargets = () => {
    const names = pendingItems().map((item) => item.name);
    const all = updatingAll() || allRunning() ? [] : (props.updateAllNames ?? []);
    return format.list([...new Set([...names, ...all])]);
  };

  const primaryActionKey = (): AppTextKey | null => {
    if (!props.onUpdateAll || actionableCount() <= 0) return null;
    if (actionableCount() > 1 || props.updateAllNames?.length) return "sidebar.updates.action.updateAll";
    const single = actionableItems()[0];
    if (single?.state === "ready") return "sidebar.updates.action.restart";
    if (single && FAILURE_STATES.has(single.state)) return "sidebar.updates.action.retry";
    return "sidebar.updates.action.update";
  };

  const withRunners = () => props.servers.some(hasRunners);
  function handleOpenChange(next: boolean): void {
    setOpen(next);
    // With nothing to start, the summary has nothing to say about the runners.
    setDetails(next && withRunners() && actionableCount() === 0);
    if (next) props.onOpen?.();
  }

  async function runUpdateAll(button: HTMLButtonElement): Promise<void> {
    if (updatingAll() || !props.onUpdateAll) return;
    setUpdatingAll(true);
    // One line for each server shows what the click does there.
    if (props.servers.length > 0) setDetails(true);
    try {
      await props.onUpdateAll(button);
    } finally {
      setUpdatingAll(false);
    }
  }

  return (
    // An open list stays when the last update ends, so the user sees how it ended.
    <Show when={count() > 0 || open() || withRunners()}>
      <Popover.Root
        open={open()}
        onOpenChange={handleOpenChange}
        anchorRef={() => trigger}
        placement={props.placement ?? "top-end"}
        gutter={8}
        modal={false}
      >
        <MotionTooltip content={t("sidebar.updates.title")} suppressed={open()} placement="top">
          <Popover.Trigger
            ref={(element: HTMLButtonElement) => {
              trigger = element;
            }}
            type="button"
            class={["sidebar-footer-round sidebar-footer-update no-drag", props.class]}
            data-has-update={count() > 0 ? "true" : undefined}
            data-update-tone={hasFailure() ? "warning" : undefined}
            aria-label={count() > 0 ? t("sidebar.updates.open", { count: count() }) : t("sidebar.updates.title")}
            aria-busy={allRunning() || updatingAll() ? "true" : undefined}
          >
            <Show when={!(allRunning() || updatingAll())} fallback={<Spinner size="sm" aria-hidden="true" />}>
              <CircleFadingArrowUp aria-hidden="true" />
              <Show when={count() > 0}>
                <span class="sidebar-footer-update-dot" aria-hidden="true" />
              </Show>
            </Show>
          </Popover.Trigger>
        </MotionTooltip>
        <Popover.Portal>
          <Popover.Content class="sidebar-updates-panel" aria-label={t("sidebar.updates.title")}>
            <Show
              when={details()}
              fallback={
                <div class="sidebar-updates-simple">
                  <Show
                    when={!updatingAll() && !allRunning() ? primaryActionKey() : null}
                    fallback={
                      <div class="sidebar-updates-status-item" data-tone={allFailed() ? "warning" : undefined}>
                        <span class="sidebar-updates-item-head">
                          <span class="sidebar-updates-item-title">{statusHeading()}</span>
                          <Show when={updatingAll() || allRunning()}>
                            <Spinner size="sm" aria-hidden="true" />
                          </Show>
                        </span>
                        <span class="sidebar-updates-item-sub" dir="auto">
                          {summaryTargets()}
                        </span>
                      </div>
                    }
                  >
                    {(key) => (
                      <Button
                        type="button"
                        variant="ghost"
                        class="sidebar-updates-primary-item"
                        data-tone={allFailed() ? "warning" : undefined}
                        onClick={(event: MouseEvent & { currentTarget: HTMLButtonElement }) =>
                          void runUpdateAll(event.currentTarget)
                        }
                      >
                        <span class="sidebar-updates-item-head">
                          <span class="sidebar-updates-primary-label">{t(key())}</span>
                          <Show when={actionableCount() > 1}>
                            <span class="sidebar-updates-item-count">{actionableCount()}</span>
                          </Show>
                        </span>
                        <span class="sidebar-updates-item-sub" dir="auto">
                          {summaryTargets()}
                        </span>
                      </Button>
                    )}
                  </Show>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    class="sidebar-updates-details-toggle"
                    onClick={() => setDetails(true)}
                  >
                    <span>{t("sidebar.updates.details")}</span>
                    <ChevronRight class="sidebar-updates-details-chevron" aria-hidden="true" />
                  </Button>
                </div>
              }
            >
              <div class="sidebar-updates-detail-head">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  class="sidebar-updates-back"
                  aria-label={t("common.back")}
                  onClick={() => setDetails(false)}
                >
                  <ArrowLeft class="sidebar-updates-back-icon" aria-hidden="true" />
                  <span>{t("sidebar.updates.title")}</span>
                </Button>
              </div>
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
                  <For each={listedServers()} keyed={(server) => server.id}>
                    {(server) => (
                      <>
                        <UpdateRow item={server()} />
                        <For each={server().runners ?? []} keyed={(runner) => runner.id}>
                          {(runner) => <UpdateRow item={runner()} runnerOf={server().name} />}
                        </For>
                      </>
                    )}
                  </For>
                </ul>
                <Show when={currentServers() > 0}>
                  <p class="sidebar-updates-current">{t("sidebar.updates.upToDate", { count: currentServers() })}</p>
                </Show>
              </Show>
            </Show>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </Show>
  );
}
