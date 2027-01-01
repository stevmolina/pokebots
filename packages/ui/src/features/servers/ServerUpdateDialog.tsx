import type { AgentApproval, UpdateRestartMode } from "@pokebots/contracts/ipc";
import { Button, ConfirmDialog, Progress, Spinner, SwitchField } from "@pokebots/ui";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, For, Show } from "solid-js";
import { Check, TriangleAlert } from "../../icons";
import { useText } from "../../text";
import { restartReasonKey } from "../updates/restart-reasons";

/** `offer` waits for the user; `downloading`, `waiting` and `restarting` run on the host. */
export type ServerUpdateStage = "offer" | "downloading" | "waiting" | "restarting" | "online" | "failed";
/** `version`: the host came back with its old version. `restart`: it did not come back in time. */
export type ServerUpdateFailure = "download" | "install" | "restart" | "version";
export type ServerUpdateDownload = "pending" | "running" | "done" | "failed";
export type ServerUpdateBusy = "start" | "now" | "cancel" | "decline";

export interface ServerUpdateApproval {
  key: string;
  name: string;
  request: AgentApproval;
  since: number;
  open: () => void;
  decline: (() => void) | null;
}

export interface ServerUpdateView {
  name: string;
  currentVersion: string;
  /** The version that the update installs. */
  version: string;
  stage: ServerUpdateStage;
  download: ServerUpdateDownload;
  /** The download percentage, or null while the host does not know it. */
  progress: number | null;
  /** The mode of the restart that the host scheduled, or null when none is scheduled. */
  restartMode: UpdateRestartMode | null;
  /** What the restart waits for, as `host-update-v1` reports it. */
  waitingFor: readonly string[];
  failure: ServerUpdateFailure | null;
  elapsedSeconds: number;
}

type StepStatus = "done" | "active" | "ready" | "failed" | "pending";

/**
 * The Pokebots update of a joined server: the download, the restart, and the server back online. One
 * confirm starts the download and the restart, because `host-update-v1` does both in one call. The
 * user can hide the dialog while the host works.
 */
export function ServerUpdateDialog(props: {
  /** Null closes the dialog. */
  update: ServerUpdateView | null;
  approval?: ServerUpdateApproval | null;
  /** Only an administrator can restart at once or cancel the restart. */
  canManage: boolean;
  busy: ServerUpdateBusy | null;
  /** A request that failed. */
  error: string | null;
  onStart: (mode: UpdateRestartMode) => void;
  onRestartNow: () => void;
  onCancelRestart: () => void;
  /** Later, Hide and Escape. The update continues on the host. */
  onHide: () => void;
  /** Closes a finished or failed update. */
  onDone: () => void;
}) {
  const { t, format } = useText();
  const [whenIdle, setWhenIdle] = createSignal(true);
  let primaryButton: HTMLButtonElement | undefined;

  const view = () => props.update;
  const stage = () => view()?.stage ?? "offer";
  const name = () => view()?.name ?? "";
  const version = () => view()?.version ?? "";
  const running = () => stage() === "downloading" || stage() === "waiting" || stage() === "restarting";
  const mode = (): UpdateRestartMode => (props.canManage && !whenIdle() ? "now" : "when-idle");
  const retry = () => view()?.failure === "download" || view()?.failure === "version";
  const elapsed = () => formatElapsed(view()?.elapsedSeconds ?? 0);
  const progressText = () => {
    const progress = view()?.progress;
    return progress === null || progress === undefined ? null : format.percent(progress / 100);
  };

  // A new update asks again whether the restart waits.
  createEffect(
    () => props.update === null,
    (closed) => {
      if (closed) setWhenIdle(true);
    },
  );
  // The result moves focus to the button that closes the dialog.
  createEffect(
    () => stage() === "online" || stage() === "failed",
    (finished) => {
      if (finished) queueMicrotask(() => primaryButton?.focus({ preventScroll: true }));
    },
  );

  const title = () => {
    switch (stage()) {
      case "offer":
        return t("server.update.dialog.updateTitle", { name: name() });
      case "online":
        return t("server.update.dialog.doneTitle", { name: name(), version: version() });
      case "failed":
        return t("server.update.dialog.failedTitle", { name: name() });
      default:
        return t("server.update.dialog.progressTitle", { name: name() });
    }
  };
  const description = () => {
    const current = view();
    switch (stage()) {
      case "offer":
        return t("server.update.dialog.offerSummary", { version: version() });
      case "online":
        return t("server.update.dialog.doneDescription", { time: elapsed() });
      case "failed":
        switch (current?.failure) {
          case "download":
            return t("server.update.status.downloadFailed", { name: name() });
          case "install":
            return t("server.update.status.installFailed", { name: name() });
          case "version":
            return t("server.update.dialog.notInstalled", { name: name(), current: current.currentVersion });
          default:
            return t("server.update.dialog.restartFailed", { name: name() });
        }
      default:
        return t("server.update.dialog.progressDescription", { time: elapsed() });
    }
  };
  const confirmLabel = () => {
    if (stage() === "online") return t("common.done");
    if (stage() === "failed") return retry() ? t("common.tryAgain") : t("common.close");
    const downloaded = view()?.download === "done";
    if (mode() === "now") return downloaded ? t("server.update.restartNow") : t("server.update.dialog.updateNow");
    return downloaded ? t("server.update.dialog.restartWhenIdle") : t("server.update.start");
  };
  const pendingLabel = () => {
    if (stage() === "offer" || stage() === "failed") return t("server.update.dialog.starting");
    if (stage() === "restarting") return t("server.update.restarting");
    if (stage() === "waiting") return t("server.update.dialog.waiting");
    const progress = progressText();
    return progress
      ? t("server.update.dialog.downloadingProgress", { progress })
      : t("server.update.dialog.downloading");
  };

  const stepStatus = (index: number): StepStatus => {
    const current = view();
    if (!current) return "pending";
    if (index === 0) {
      if (current.download === "running") return "active";
      if (current.download === "done") return "done";
      if (current.download === "failed") return "failed";
      return current.stage === "offer" ? "ready" : "pending";
    }
    if (current.stage === "online") return "done";
    if (index === 2) return "pending";
    if (current.stage === "waiting" || current.stage === "restarting") return "active";
    if (current.stage === "failed" && current.failure !== "download") return "failed";
    if (current.stage === "offer" && current.download === "done") return "ready";
    return "pending";
  };

  const approval = () =>
    (
      stage() === "offer"
        ? mode() === "when-idle"
        : view()?.restartMode === "when-idle" && (stage() === "downloading" || stage() === "waiting")
    )
      ? props.approval
      : null;
  const liveDetail = (): string | null => {
    const current = view();
    if (!current) return null;
    if (current.download === "running") {
      const progress = progressText();
      return progress
        ? t("server.update.dialog.downloadRunning", { progress })
        : t("server.update.dialog.downloadPreparing");
    }
    if (current.stage === "restarting") {
      return t("server.update.dialog.restartRunning", { version: version() });
    }
    if (current.stage === "waiting") {
      if (approval()) return null;
      return current.waitingFor.length > 0
        ? t("server.update.dialog.restartWaiting", {
            reasons: format.list(current.waitingFor.map((reason) => t(restartReasonKey(reason)))),
          })
        : t("server.update.dialog.restartSoon");
    }
    return null;
  };

  const stepLabels = () => [
    view()?.download === "done" ? t("server.update.dialog.stepDownloaded") : t("server.update.dialog.stepDownload"),
    t("server.update.dialog.stepRestart"),
    t("server.update.dialog.onlineStep"),
  ];
  const stepLabelAt = (index: number) => stepLabels()[index] ?? "";

  const restartActions = () =>
    props.canManage &&
    view()?.restartMode !== null &&
    view()?.restartMode !== undefined &&
    (stage() === "downloading" || stage() === "waiting");

  const showLiveStatus = () => view()?.download === "running" || liveDetail() !== null || restartActions();

  return (
    <ConfirmDialog
      open={props.update !== null}
      tone="default"
      icon={null}
      initialFocus={running() ? "cancel" : "confirm"}
      title={title()}
      description={description()}
      confirmLabel={confirmLabel()}
      pendingLabel={pendingLabel()}
      cancelLabel={running() ? t("server.update.dialog.hide") : t("server.update.dialog.later")}
      pending={running() || props.busy === "start" || props.busy === "decline"}
      dismissWhilePending
      hideCancel={stage() === "online" || stage() === "failed"}
      error={props.error ?? undefined}
      confirmRef={(element) => {
        primaryButton = element;
      }}
      onCancel={() => props.onHide()}
      onConfirm={() => {
        if (stage() === "offer" || (stage() === "failed" && retry())) props.onStart(mode());
        else if (stage() === "online" || stage() === "failed") props.onDone();
      }}
    >
      <div class="server-update-dialog-body" data-stage={stage()}>
        <ol class="server-update-stepper" aria-label={t("server.update.dialog.steps")}>
          <For each={[0, 1, 2]}>
            {(index) => (
              <li
                class="server-update-stepper-item"
                data-status={stepStatus(index)}
                aria-current={stepStatus(index) === "active" || stepStatus(index) === "ready" ? "step" : undefined}
              >
                <span class="server-update-stepper-node" aria-hidden="true">
                  <StepNode status={stepStatus(index)} />
                </span>
                <span class="server-update-stepper-label">{stepLabelAt(index)}</span>
              </li>
            )}
          </For>
        </ol>
        <Show when={approval()} keyed>
          {(item) => <RestartApproval item={item} busy={props.busy} canManage={props.canManage} />}
        </Show>
        <Show when={showLiveStatus()}>
          <div class="server-update-live-status">
            <Show when={liveDetail()}>{(detail) => <p class="server-update-live-detail">{detail()}</p>}</Show>
            <Show when={view()?.download === "running"}>
              <Progress
                class="server-update-step-progress"
                value={view()?.progress ?? 0}
                indeterminate={view()?.progress === null}
                aria-label={stepLabelAt(0)}
              />
            </Show>
            <Show when={restartActions()}>
              <div class="server-update-step-actions">
                <Show when={view()?.restartMode === "when-idle"}>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    loading={props.busy === "now"}
                    disabled={props.busy !== null}
                    onClick={() => props.onRestartNow()}
                  >
                    {t("server.update.restartNow")}
                  </Button>
                </Show>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  loading={props.busy === "cancel"}
                  disabled={props.busy !== null}
                  onClick={() => props.onCancelRestart()}
                >
                  {t("server.update.dialog.cancelRestart")}
                </Button>
              </div>
            </Show>
          </div>
        </Show>
        <Show when={stage() === "offer" && props.canManage}>
          <div class="server-update-idle-row">
            <SwitchField
              checked={whenIdle()}
              onChange={setWhenIdle}
              label={t("server.update.dialog.waitIdle")}
              description={t("server.update.dialog.waitIdleDescription")}
            />
          </div>
        </Show>
      </div>
    </ConfirmDialog>
  );
}

function RestartApproval(props: { item: ServerUpdateApproval; busy: ServerUpdateBusy | null; canManage: boolean }) {
  const { t, sourceText } = useText();
  const age = () => Math.max(0, Math.floor((Date.now() - props.item.since) / 1000));
  const [seconds, setSeconds] = createSignal(age());
  createEffect(
    () => props.item.since,
    () => {
      const timer = setInterval(() => setSeconds(age()), 1000);
      return () => clearInterval(timer);
    },
  );
  const action = () => {
    const { reason, kind } = props.item.request;
    if (reason) return sourceText(reason);
    if (kind === "command") return t("prompt.approval.title.command");
    if (kind === "file-change") return t("prompt.approval.title.fileChange");
    return t("prompt.approval.title.permissions");
  };
  return (
    <div class="server-update-live-status">
      <p class="server-update-live-detail">
        {t("server.update.dialog.approvalWait", { name: props.item.name, time: formatElapsed(seconds()) })}
      </p>
      <p class="server-update-approval-action">{action()}</p>
      <div class="server-update-step-actions">
        <Button type="button" size="xs" variant="outline" disabled={props.busy !== null} onClick={props.item.open}>
          {t("server.update.dialog.openApproval")}
        </Button>
        <Show when={props.item.decline && props.canManage && seconds() >= 15 * 60}>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            loading={props.busy === "decline"}
            disabled={props.busy !== null}
            onClick={() => props.item.decline?.()}
          >
            {t("server.update.dialog.declineApproval")}
          </Button>
        </Show>
      </div>
    </div>
  );
}

function StepNode(props: { status: StepStatus }): JSX.Element {
  return (
    <Show when={props.status !== "active"} fallback={<Spinner size="sm" />}>
      <Show when={props.status !== "done"} fallback={<Check />}>
        <Show when={props.status !== "failed"} fallback={<TriangleAlert />}>
          <Show when={props.status === "ready"}>
            <span class="server-update-stepper-dot" />
          </Show>
        </Show>
      </Show>
    </Show>
  );
}

/** Minutes and seconds, as the restart dialog shows them. */
function formatElapsed(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
