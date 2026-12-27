import {
  type ChatQueueStatus,
  queueElapsed,
  queueStateText,
  queueWaitReasonText,
} from "@pokebots/team-client/chat-state";
import { Clock3 } from "@pokebots/ui";
import { type TextValue, useText } from "@pokebots/ui/text";
import { createSignal, onSettled, Show } from "solid-js";

/** "Queued" or "Starting", and the reason: the parts that do not change each second. */
export function queueStatusLabel(status: ChatQueueStatus, t: TextValue["t"]): string {
  const state = t(queueStateText[status.state]);
  return status.reason ? `${state}. ${t(queueWaitReasonText[status.reason])}` : state;
}

/** The time that a message waits. It counts while the page is visible. */
export function QueueWaitTime(props: { since: string }) {
  const [now, setNow] = createSignal(Date.now());
  onSettled(() => {
    const tick = () => {
      if (document.visibilityState === "visible") setNow(Date.now());
    };
    const timer = window.setInterval(tick, 1_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  });
  return <span class="queue-wait-time">{queueElapsed(props.since, now())}</span>;
}

/** "Queued · 1:12 · reason". The time is not read aloud. A sidebar row shows it in the place of its time. */
export function QueueWaitText(props: { status: ChatQueueStatus; hideTime?: boolean }) {
  const { t } = useText();
  return (
    <span class="queue-wait-text" title={queueStatusLabel(props.status, t)}>
      <span class="queue-wait-state">{t(queueStateText[props.status.state])}</span>
      <Show when={props.hideTime ? null : props.status.since}>
        {(since) => (
          <>
            {" · "}
            <QueueWaitTime since={since()} />
          </>
        )}
      </Show>
      <Show when={props.status.reason}>{(reason) => <span> · {t(queueWaitReasonText[reason()])}</span>}</Show>
    </span>
  );
}

/** The line of a chat whose message waits for its turn, in the place of the activity line. */
export function QueueWaitStatus(props: { status: ChatQueueStatus }) {
  const { t } = useText();
  return (
    <div class="queue-wait-line" data-state={props.status.state}>
      <Clock3 aria-hidden="true" />
      <span class="sr-only" role="status">
        {queueStatusLabel(props.status, t)}
      </span>
      <span aria-hidden="true" dir="auto">
        <QueueWaitText status={props.status} />
      </span>
    </div>
  );
}
