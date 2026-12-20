import mascotBlue from "@pokebots/brand/assets/pokebots/blue.webp";
import type { UpdateStatus } from "@pokebots/contracts/ipc";
import { createEffect, createSignal, Show } from "solid-js";
import { Button } from "../../button";
import { TriangleAlert } from "../../icons";
import { Progress } from "../../progress";
import { Spinner } from "../../surface";
import { useText } from "../../text";
import { updateWaitState } from "./update-status";

const DISMISS_DELAY_MS = 10_000;

export interface AppUpdateScreenProps {
  status: UpdateStatus;
  onUpdate: () => Promise<void>;
  onOpenDownloadPage?: () => void;
  onDismiss?: () => void;
}

export function AppUpdateScreen(props: AppUpdateScreenProps) {
  const { t, format, errorMessage } = useText();
  const [actionPending, setActionPending] = createSignal(false);
  const [actionError, setActionError] = createSignal<string | null>(null);

  const phase = () => props.status.phase;
  const installing = () => phase() === "installing" || (actionPending() && phase() === "ready");
  const waiting = () => updateWaitState(props.status) === "waiting";
  const downloading = () => phase() === "downloading";
  const ready = () => phase() === "ready" && !installing();
  const failed = () => Boolean(actionError()) || phase() === "error";

  const progress = () => {
    if (ready()) return 100;
    if (downloading() && props.status.progress !== null) {
      return Math.min(100, Math.max(0, Math.round(props.status.progress)));
    }
    return null;
  };

  const indeterminate = () => installing() || (downloading() && progress() === null);
  const showProgressBar = () => ready() || installing() || downloading();

  const title = () => {
    if (failed()) return t("account.menu.updateFailed");
    if (waiting()) return t("status.update.waitingForWork");
    if (installing()) return t("update.screen.installingTitle");
    if (downloading()) return t("update.screen.downloadingTitle");
    if (ready()) return t("update.screen.readyTitle");
    return t("account.update.available");
  };

  const subtitle = () => {
    if (failed()) {
      const reason = actionError() ?? props.status.message;
      return errorMessage(reason, t("update.required.failed"));
    }
    if (waiting()) return t("update.scheduled.whenIdle");
    if (installing()) return t("update.screen.installingSubtitle");
    if (downloading()) {
      const pct = progress();
      return pct === null
        ? t("update.screen.downloadingSubtitle")
        : t("account.update.downloadingLabel", { percent: format.number(pct) });
    }
    return t("update.screen.readySubtitle");
  };

  // A restart can wait for local agents. Keep a way back for long waits.
  const [longWait, setLongWait] = createSignal(false);
  createEffect(
    () => installing() && Boolean(props.onDismiss),
    (waiting) => {
      setLongWait(false);
      if (!waiting) return;
      const timer = setTimeout(() => setLongWait(true), DISMISS_DELAY_MS);
      return () => clearTimeout(timer);
    },
  );

  const primaryLabel = () => {
    if (waiting()) return t("update.action.waiting");
    if (installing()) return t("update.action.restarting");
    if (ready()) return t("update.action.restart");
    if (downloading()) return t("update.action.downloading");
    if (failed()) return t("common.retry");
    return t("update.action.download");
  };

  const primaryDisabled = () => installing() || downloading() || props.status.managedByHost === true;

  async function handlePrimaryAction(): Promise<void> {
    if (primaryDisabled()) return;
    setActionError(null);
    setActionPending(true);
    try {
      await props.onUpdate();
    } catch (cause) {
      setActionError(errorMessage(cause, t("update.required.failed")));
    } finally {
      setActionPending(false);
    }
  }

  return (
    <section
      class="app-update-screen"
      aria-labelledby="app-update-screen-title"
      aria-describedby="app-update-screen-subtitle"
      data-phase={installing() ? "installing" : phase()}
    >
      <div class="app-update-screen__card">
        <div class="app-update-screen__mark" aria-hidden="true">
          <img src={mascotBlue} alt="" width={112} height={112} draggable={false} />
        </div>

        <h1 id="app-update-screen-title" class="app-update-screen__title">
          {title()}
        </h1>

        <p
          id="app-update-screen-subtitle"
          class={
            installing() && !waiting()
              ? "sr-only"
              : failed()
                ? "app-update-screen__subtitle app-update-screen__subtitle--error"
                : "app-update-screen__subtitle"
          }
          role={failed() ? "alert" : "status"}
        >
          <Show when={failed()}>
            <TriangleAlert class="app-update-screen__error-icon" aria-hidden="true" />
          </Show>
          <span>{subtitle()}</span>
        </p>

        <Show when={showProgressBar()}>
          <div class="app-update-screen__progress">
            <Progress
              class="app-update-screen__progress-bar"
              value={progress() ?? 0}
              indeterminate={indeterminate()}
              aria-label={title()}
            />
          </div>
        </Show>

        <div class="app-update-screen__actions">
          <Button
            variant="default"
            type="button"
            class="app-update-screen__primary"
            disabled={primaryDisabled()}
            onClick={() => void handlePrimaryAction()}
          >
            <Show when={installing() || downloading()}>
              <Spinner class="app-update-screen__spinner" aria-hidden="true" />
            </Show>
            <span>{primaryLabel()}</span>
          </Button>

          <Show when={(ready() || failed()) && props.onOpenDownloadPage}>
            {(openDownload) => (
              <Button
                variant="ghost"
                size="sm"
                type="button"
                class="app-update-screen__link"
                onClick={() => openDownload()()}
              >
                {t("update.screen.downloadLatest")}
              </Button>
            )}
          </Show>

          <Show when={(!installing() || waiting() || longWait()) && props.onDismiss}>
            {(dismiss) => (
              <Button
                variant="ghost"
                size="sm"
                type="button"
                class="app-update-screen__dismiss"
                onClick={() => dismiss()()}
              >
                {t("update.screen.hide")}
              </Button>
            )}
          </Show>
        </div>
      </div>
    </section>
  );
}
