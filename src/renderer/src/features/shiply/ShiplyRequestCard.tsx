import { Skeleton, Smartphone } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createSignal, Show } from "solid-js";
import { ShiplyApprovalBody } from "./ShiplyApprovalBody";
import ShiplySessionCard, { type ShiplyOpen } from "./ShiplySessionCard";
import { createShiplyRead } from "./shiply-hooks";
import type { ShiplyTarget } from "./shiply-target";

/** "Not now" hides the buttons of a request in this window. The request itself ends at the host. */
const dismissed = new Set<string>();

/** The inline card of a paid device that a person must approve. */
export default function ShiplyRequestCard(props: {
  target: ShiplyTarget;
  requestId: string;
  onOpen: ShiplyOpen | undefined;
}) {
  const { t, errorMessage } = useText();
  const calls = props.target.calls;
  const read = createShiplyRead(calls, () => calls.request(props.requestId), false);
  const [hiddenNow, setHiddenNow] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [problem, setProblem] = createSignal<string | undefined>(undefined);
  const request = () => read.value();
  const isDismissed = () => hiddenNow() || dismissed.has(props.requestId);

  const approve = async (maxCents: number) => {
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await calls.approve(props.requestId, maxCents);
      if (result.state === "unavailable") setProblem(result.reason);
      // The price changed: the new request shows its new maximum.
      if (result.state === "approval_required" && result.request.requestId === props.requestId)
        read.accept(result.request);
      else await read.reload();
    } catch (error) {
      setProblem(errorMessage(error, t("shiply.approval.failed")));
    } finally {
      setBusy(false);
    }
  };

  const status = () => {
    const value = request();
    if (!value) return read.failed() ? "" : t("shiply.state.loading");
    if (value.state === "starting") return t("shiply.state.starting");
    if (value.state === "expired") return t("shiply.approval.expired");
    if (value.state === "failed") return t("shiply.ended.failed");
    if (value.state === "started") return t("shiply.approval.started");
    return isDismissed() ? t("shiply.approval.dismissed") : t("shiply.approval.waiting");
  };

  return (
    <Show
      when={request()?.state === "started" ? request()?.session : undefined}
      fallback={
        <article class="shiply-card" aria-label={t("shiply.approval.label")}>
          <header class="shiply-card-header">
            <Smartphone class="shiply-card-icon" aria-hidden="true" />
            <span class="shiply-card-title">{t("shiply.approval.label")}</span>
            <span class="shiply-spacer" />
            <span class="shiply-status" role="status">
              {status()}
            </span>
          </header>
          <Show
            when={request()}
            fallback={
              <Show when={read.failed()} fallback={<Skeleton class="shiply-screen-skeleton" />}>
                <div class="shiply-message">
                  <p class="shiply-message-body">{t("shiply.approval.gone")}</p>
                </div>
              </Show>
            }
          >
            {(value) => (
              <Show when={value().state === "pending" && !isDismissed()}>
                <ShiplyApprovalBody
                  request={value()}
                  busy={busy()}
                  onApprove={(maxCents) => void approve(maxCents)}
                  onDismiss={() => {
                    dismissed.add(props.requestId);
                    setHiddenNow(true);
                  }}
                />
              </Show>
            )}
          </Show>
          <Show when={problem()}>
            {(text) => (
              <p class="shiply-error" role="alert">
                {text()}
              </p>
            )}
          </Show>
        </article>
      }
    >
      {(session) => <ShiplySessionCard target={props.target} session={session()} onOpen={props.onOpen} />}
    </Show>
  );
}
