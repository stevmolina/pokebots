import { Button, Maximize2, Monitor, Skeleton, X } from "@pokebots/ui";
import { onCleanup, Show } from "solid-js";
import { useText } from "../../text";

export type ComputerLiveViewStatus = "live" | "snapshot" | "loading" | "unavailable";

export interface ComputerLiveViewCardProps {
  /** Data-URL screenshot of the cloud computer's desktop. */
  screenshotUrl?: string | undefined;
  /** Whether the preview is live (auto-refreshing), a retained snapshot, or loading. */
  status: ComputerLiveViewStatus;
  /** Opens the maximize overlay. */
  onMaximize?: (() => void) | undefined;
  /**
   * Reads the live view link and opens it. Absent for a person who may not manage the server's cloud
   * computers: the card then shows `note` and no button.
   */
  onOpen?: (() => void) | undefined;
  /** The open is on its way. */
  busy?: boolean | undefined;
  /** Why the last open failed, or why there is no button. */
  note?: string | undefined;
}

export function ComputerLiveViewCard(props: ComputerLiveViewCardProps) {
  const { t } = useText();
  return (
    <article class="computer-preview-card">
      <header class="computer-preview-header">
        <Monitor aria-hidden="true" />
        <span class="computer-preview-title">{t("chat.computerLiveView.title")}</span>
        <Show when={props.status === "live"}>
          <span class="computer-preview-live-dot" aria-hidden="true" />
          <span class="computer-preview-live-label">{t("chat.computerLiveView.live")}</span>
        </Show>
        <Show when={props.status === "snapshot"}>
          <span class="computer-preview-status-label">{t("chat.computerLiveView.snapshot")}</span>
        </Show>
        <span class="computer-preview-spacer" />
        <Show when={props.onOpen}>
          {(open) => (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              class="computer-preview-open-link"
              disabled={props.busy}
              onClick={() => open()()}
              title={t("chat.computerLiveView.open")}
            >
              {t("chat.computerLiveView.open")}
            </Button>
          )}
        </Show>
        <Show when={props.onMaximize}>
          {(maximize) => (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              class="computer-preview-maximize-btn"
              onClick={() => maximize()()}
            >
              <Maximize2 aria-hidden="true" />
              <span>{t("chat.computerLiveView.maximize")}</span>
            </Button>
          )}
        </Show>
      </header>
      <div class="computer-preview-viewport">
        <Show
          when={props.screenshotUrl}
          fallback={
            <Show
              when={props.status === "loading"}
              fallback={
                <div class="computer-preview-fallback">
                  <Monitor aria-hidden="true" />
                  <Show when={props.note}>{(note) => <span>{note()}</span>}</Show>
                </div>
              }
            >
              <Skeleton class="computer-preview-skeleton" />
            </Show>
          }
        >
          {(url) => (
            <Button
              type="button"
              variant="ghost"
              class="computer-preview-image-btn"
              onClick={() => props.onMaximize?.()}
              disabled={!props.onMaximize}
            >
              <img src={url()} alt={t("chat.computerLiveView.screenshotAlt")} class="computer-preview-image" />
              <Show when={props.onMaximize}>
                <span class="computer-preview-image-overlay">
                  <Maximize2 aria-hidden="true" />
                  <span>{t("chat.computerLiveView.maximize")}</span>
                </span>
              </Show>
            </Button>
          )}
        </Show>
      </div>
    </article>
  );
}

export interface ComputerPreviewOverlayProps {
  screenshotUrl: string;
  status: ComputerLiveViewStatus;
  onClose: () => void;
}

export function ComputerPreviewOverlay(props: ComputerPreviewOverlayProps) {
  const { t } = useText();
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") props.onClose();
  };
  document.addEventListener("keydown", onKeyDown);
  onCleanup(() => document.removeEventListener("keydown", onKeyDown));
  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: Backdrop dismiss; Escape is handled by the document listener above. */
    /* biome-ignore lint/a11y/useKeyWithClickEvents: Keyboard dismiss handled by the document keydown listener. */
    <div class="computer-overlay" onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <div class="computer-overlay-content">
        <header class="computer-overlay-header">
          <Monitor aria-hidden="true" />
          <span>{t("chat.computerLiveView.title")}</span>
          <Show when={props.status === "live"}>
            <span class="computer-preview-live-dot" aria-hidden="true" />
            <span class="computer-preview-live-label">{t("chat.computerLiveView.live")}</span>
          </Show>
          <Show when={props.status === "snapshot"}>
            <span class="computer-preview-status-label">{t("chat.computerLiveView.snapshot")}</span>
          </Show>
          <span class="computer-preview-spacer" />
          <Button type="button" size="sm" variant="ghost" onClick={() => props.onClose()}>
            <X aria-hidden="true" />
            {t("chat.computerLiveView.close")}
          </Button>
        </header>
        <div class="computer-overlay-viewport">
          <img src={props.screenshotUrl} alt={t("chat.computerLiveView.screenshotAlt")} />
        </div>
      </div>
    </div>
  );
}
