import { Button, Monitor } from "@pokebots/ui";
import { Show } from "solid-js";
import { useText } from "../../text";
import { UiBlockCard } from "./ui-blocks/UiBlockCard";

/**
 * What happens after the reset. `continues`: a routine goes on with the work. `ask`: nothing does, so
 * the user asks the agent. `reset`: the time is back.
 */
export type ComputerTimeUpState = "continues" | "ask" | "reset";

export interface ComputerTimeUpCardProps {
  /** The reset time of the service, in the reader's clock. */
  time: string;
  /** The computer of this work exists, paused with its files. */
  saved: boolean;
  state: ComputerTimeUpState;
  /** Deletes the routine that continues the work. */
  onStop?: (() => void) | undefined;
  /** Asks the agent to go on now, on the computer of this server. */
  onContinueHere?: (() => void) | undefined;
  /** The name of this server, for the label of `onContinueHere`. */
  serverName?: string | undefined;
  busy?: boolean | undefined;
  /** Why the last button did not work. */
  error?: string | undefined;
}

/** A cloud computer did not start because today's time is used up. */
export function ComputerTimeUpCard(props: ComputerTimeUpCardProps) {
  const { t } = useText();
  const continues = () => props.state === "continues";
  return (
    <UiBlockCard
      class="marketplace-suggestion setting-link-card computer-time-up-card"
      status="pending"
      busy={props.busy}
      error={props.error}
      title={props.state === "reset" ? t("chat.computerTimeUp.titlePast") : t("chat.computerTimeUp.title")}
      icon={
        <span class="ui-block-icon setting-link-icon">
          <Monitor aria-hidden="true" />
        </span>
      }
      actions={
        <Show when={continues()}>
          <Show when={props.onStop}>
            {(stop) => (
              <Button type="button" size="sm" variant="secondary" disabled={props.busy} onClick={() => stop()()}>
                {t("chat.computerTimeUp.stop")}
              </Button>
            )}
          </Show>
          <Show when={props.onContinueHere}>
            {(go) => (
              <Button type="button" size="sm" variant="outline" disabled={props.busy} onClick={() => go()()}>
                {props.serverName
                  ? t("chat.computerTimeUp.continueOn", { server: props.serverName })
                  : t("chat.computerTimeUp.continueHere")}
              </Button>
            )}
          </Show>
        </Show>
      }
    >
      <p class="setting-link-note">
        <Show when={props.saved}>{`${t("chat.computerTimeUp.saved")} `}</Show>
        {props.state === "continues"
          ? t("chat.computerTimeUp.continues", { time: props.time })
          : props.state === "ask"
            ? t("chat.computerTimeUp.ask", { time: props.time })
            : t("chat.computerTimeUp.reset", { time: props.time })}
      </p>
    </UiBlockCard>
  );
}
