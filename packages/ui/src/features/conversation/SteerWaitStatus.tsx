import { type AgentSteerWait, STEER_WAIT_SHOWN_AFTER_MS } from "@pokebots/contracts/ipc";
import { Button, Clock3, toast } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, Show } from "solid-js";

export interface SteerWaitStatusProps {
  wait: AgentSteerWait;
  /** Ends the running step, so the agent reads the message now. A rejection says that it did not. */
  onSendNow: ((wait: AgentSteerWait) => Promise<void>) | undefined;
}

/**
 * One short line under a message that the agent did not read yet, because a step still runs, with the
 * action that stops the step. It shows only after a short wait: most messages are read before that.
 */
export function SteerWaitStatus(props: SteerWaitStatusProps): JSX.Element {
  const { t } = useText();
  const [shown, setShown] = createSignal(false);
  /** The turn that the action stops. The turn after it reads the message, or offers the action again. */
  const [stopping, setStopping] = createSignal<string | null>(null);
  createEffect(
    () => props.wait.since,
    (since) => {
      const left = Date.parse(since) + STEER_WAIT_SHOWN_AFTER_MS - Date.now();
      if (!(left > 0)) {
        setShown(true);
        return;
      }
      const timer = window.setTimeout(() => setShown(true), left);
      return () => window.clearTimeout(timer);
    },
  );
  async function sendNow(send: (wait: AgentSteerWait) => Promise<void>): Promise<void> {
    const { wait } = props;
    setStopping(wait.turnId);
    try {
      await send(wait);
    } catch {
      setStopping(null);
      toast.error(t("common.steerWait.failed"));
    }
  }
  return (
    <Show when={shown()}>
      <div class="steer-wait-status">
        <span role="status" class="steer-wait-label">
          <Clock3 aria-hidden="true" />
          {t("common.steerWait.waiting")}
        </span>
        <Show when={props.onSendNow}>
          {(send) => (
            <Button
              variant="ghost"
              size="xs"
              class="steer-wait-action"
              title={t("common.steerWait.sendNowTooltip")}
              disabled={stopping() === props.wait.turnId}
              onClick={() => void sendNow(send())}
            >
              {t("common.steerWait.sendNow")}
            </Button>
          )}
        </Show>
      </div>
    </Show>
  );
}
