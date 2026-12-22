import type { ShiplyStatus } from "@pokebots/contracts/team-protocol/shiply-v1";
import { Button } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createEffect, createSignal, Show } from "solid-js";
import { elapsedLabel } from "./shiply-format";
import { createNow } from "./shiply-hooks";
import type { ShiplyCalls } from "./shiply-port";

/** The host also sends a change event. This read covers one that a lost connection dropped. */
const LINK_INTERVAL = 3_000;

/** Connect, the code of a link that waits, reconnect and offline. Nothing for a linked person. */
export function ShiplyLink(props: {
  calls: ShiplyCalls;
  status: ShiplyStatus;
  onStatus: (status: ShiplyStatus) => void;
  onReload: () => void;
  openUrl: (url: string) => void;
}) {
  const { t, errorMessage } = useText();
  const [busy, setBusy] = createSignal(false);
  const [problem, setProblem] = createSignal<string | undefined>(undefined);
  const now = createNow(() => props.status.state === "linking");
  createEffect(
    () => props.status.state === "linking",
    (waiting) => {
      if (!waiting) return;
      const timer = window.setInterval(() => props.onReload(), LINK_INTERVAL);
      return () => window.clearInterval(timer);
    },
  );
  const run = async (call: () => Promise<ShiplyStatus>) => {
    setBusy(true);
    setProblem(undefined);
    try {
      props.onStatus(await call());
    } catch (error) {
      setProblem(errorMessage(error, t("shiply.link.failed")));
    } finally {
      setBusy(false);
    }
  };
  const connect = () => void run(() => props.calls.linkStart());
  return (
    <div class="shiply-link">
      <Show when={props.status.state === "unlinked"}>
        <p>{t("shiply.link.intro")}</p>
        <Button type="button" class="shiply-action" disabled={busy()} onClick={connect}>
          {t("shiply.link.connect")}
        </Button>
      </Show>
      <Show when={props.status.state === "linking"}>
        <p>{t("shiply.link.compare")}</p>
        <p class="shiply-code">{props.status.userCode}</p>
        <Show when={props.status.expiresAt}>
          {(expiresAt) => (
            <p class="shiply-muted">{t("shiply.link.expires", { time: elapsedLabel(expiresAt() - now()) })}</p>
          )}
        </Show>
        <div class="shiply-actions">
          <Show when={props.status.verificationUrl}>
            {(url) => (
              <Button type="button" class="shiply-action" onClick={() => props.openUrl(url())}>
                {t("shiply.link.open")}
              </Button>
            )}
          </Show>
          <Button
            type="button"
            variant="ghost"
            class="shiply-action"
            disabled={busy()}
            onClick={() => void run(() => props.calls.linkCancel())}
          >
            {t("common.cancel")}
          </Button>
        </div>
      </Show>
      <Show when={props.status.state === "reconnect"}>
        <p>{t("shiply.link.reconnectText")}</p>
        <Button type="button" class="shiply-action" disabled={busy()} onClick={connect}>
          {t("shiply.link.reconnect")}
        </Button>
      </Show>
      <Show when={props.status.state === "offline"}>
        <p>{t("shiply.link.offlineText")}</p>
        <Button type="button" variant="secondary" class="shiply-action" onClick={() => props.onReload()}>
          {t("shiply.link.retry")}
        </Button>
      </Show>
      <Show when={problem() ?? props.status.reason}>
        {(text) => (
          <p class="shiply-muted" role="status">
            {text()}
          </p>
        )}
      </Show>
    </div>
  );
}
