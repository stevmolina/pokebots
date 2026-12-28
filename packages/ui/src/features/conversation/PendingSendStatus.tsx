import { Button, ErrorReference, IconButton, Pencil, Popover, TriangleAlert, X } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import type { JSX } from "@solidjs/web";
import { createMemo, Show } from "solid-js";

/** The connection dropped while the host may have been storing the message. Its sentence adds nothing. */
const LINK_DROPPED_REFERENCE = "http/503/remote_disconnected";

export interface PendingSendStatusProps {
  state: "waiting" | "offline" | "sending" | "failed";
  /** A `waiting` message stands behind an earlier one that failed or waits for its server. */
  held?: boolean | undefined;
  /** The connection dropped before the host answered, so the host may have stored the message. */
  deliveryUnconfirmed?: boolean | undefined;
  /**
   * How far the app is in finding out whether an unconfirmed message arrived. `reconnecting` waits
   * for the server, `checking` waits for the chat to load. Null: the chat does not show it.
   */
  check?: "reconnecting" | "checking" | null | undefined;
  /** The server that an `offline` message waits for. */
  serverName?: string | undefined;
  /** Why the send failed, when the host or the connection said. */
  error?: string | null;
  recovery?: { label: string; action: () => void; busy: boolean } | undefined;
  /** The support reference of the failure, when it has one. */
  errorReference?: string | null;
  /** The composer shows the update notice; keep recovery actions without a second error. */
  updateRequired?: boolean;
  /** The host drops a repeated send of this message, so Retry cannot store it twice. */
  retrySafe: boolean;
  /** Edit needs an empty composer, so the failed message replaces nothing the user wrote. */
  canEdit: boolean;
  /** Retry, or Send again after the check found no copy of the message in the chat. */
  onRetry: () => void;
  onEdit: () => void;
  onDismiss: () => void;
}

type StatusView = "none" | "held" | "offline" | "reconnecting" | "checking" | "notDelivered" | "failed";

/**
 * One short line under a message that the host has not stored yet. A send in flight shows nothing.
 * A message whose answer was lost waits for the server and then for the chat: the chat drops the row
 * when it shows the message, and otherwise the line says "Not delivered" with Send again. A failure
 * that the host answered says "Not sent" with its reason. The support code stays behind Details.
 * The status text is a polite live region that stays while the send runs, so a reader hears the
 * change without moving focus.
 */
export function PendingSendStatus(props: PendingSendStatusProps): JSX.Element {
  const { t } = useText();
  const view = createMemo((): StatusView => {
    if (props.state === "waiting") return props.held ? "held" : "none";
    if (props.state === "sending") return "none";
    if (props.state === "offline") return props.deliveryUnconfirmed ? "reconnecting" : "offline";
    if (!props.deliveryUnconfirmed) return "failed";
    if (props.check === "reconnecting") return "reconnecting";
    if (props.check === "checking") return "checking";
    return "notDelivered";
  });
  const failure = () => view() === "failed" || view() === "notDelivered";
  const recovery = () => (view() === "failed" && !props.updateRequired ? props.recovery : undefined);
  const tone = () => (failure() ? "danger" : "muted");
  // The reason says only that the connection dropped, which "Not delivered" already says.
  const reason = () =>
    view() === "failed" && props.errorReference !== LINK_DROPPED_REFERENCE ? (props.error ?? null) : null;
  const canResend = () =>
    !props.updateRequired && (view() === "notDelivered" || (view() === "failed" && props.retrySafe));
  return (
    <div
      class="pending-send-status"
      data-recovery={recovery() ? "" : undefined}
      data-state={props.state}
      data-view={view()}
      data-tone={tone()}
    >
      <span role="status" class="pending-send-label">
        <Show when={view() === "held"}>{t("chat.send.waiting")}</Show>
        <Show when={view() === "offline"}>
          {t("chat.send.offline", { server: props.serverName ?? t("app.page.serverFallback") })}
        </Show>
        <Show when={view() === "reconnecting"}>{t("chat.send.reconnecting")}</Show>
        <Show when={view() === "checking"}>{t("chat.send.checking")}</Show>
        <Show when={failure() && !props.updateRequired}>
          <TriangleAlert aria-hidden="true" />
          {view() === "notDelivered" ? t("chat.send.notDelivered") : t("chat.send.failed")}
          <Show when={reason()}>{(text) => <span class="pending-send-error">{text()}</span>}</Show>
        </Show>
      </span>
      <Show when={recovery()}>
        {(step) => (
          <Button size="sm" disabled={step().busy} onClick={() => step().action()}>
            {step().label}
          </Button>
        )}
      </Show>
      <Show when={canResend()}>
        <Button variant="ghost" size="xs" class="pending-send-action" onClick={() => props.onRetry()}>
          {view() === "notDelivered" ? t("chat.send.sendAgain") : t("common.retry")}
        </Button>
      </Show>
      <Show when={failure() && props.errorReference}>
        {(reference) => (
          <Popover.Root placement="top-end" gutter={6}>
            <Popover.Trigger as={Button} variant="ghost" size="xs" class="pending-send-action">
              {t("chat.send.details")}
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content class="ui-popover-menu-surface pending-send-details">
                <Show when={props.error}>
                  {(text) => <Popover.Description class="pending-send-details-text">{text()}</Popover.Description>}
                </Show>
                <ErrorReference reference={reference()} />
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        )}
      </Show>
      <Show when={view() === "offline" || view() === "failed"}>
        <IconButton
          variant="ghost"
          size="icon-xs"
          label={t("chat.send.edit")}
          disabled={!props.canEdit}
          onClick={() => props.onEdit()}
        >
          <Pencil aria-hidden="true" />
        </IconButton>
      </Show>
      <Show when={view() !== "none" && view() !== "held"}>
        <IconButton
          variant="ghost"
          size="icon-xs"
          label={props.state === "offline" ? t("chat.send.cancel") : t("chat.send.dismiss")}
          onClick={() => props.onDismiss()}
        >
          <X aria-hidden="true" />
        </IconButton>
      </Show>
    </div>
  );
}
