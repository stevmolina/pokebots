import type { AppTextKey } from "@pokebots/i18n";
import { Show } from "solid-js";
import { Button } from "../../button";
import { SettingsLinkGroup } from "../../components/SettingsPanel";
import { Monitor } from "../../icons";
import { useText } from "../../text";

/** What the agent's cloud computer does now. A paused machine is asleep. */
export type AgentComputerCardStatus = "asleep" | "starting" | "active";

const STATUS_LABEL = {
  asleep: "chat.computerCard.asleep",
  starting: "chat.computerCard.starting",
  active: "chat.computerCard.active",
} as const satisfies Record<AgentComputerCardStatus, AppTextKey>;

export interface AgentComputerCardProps {
  /** The agent's name, for "Ada’s computer". */
  agentName: string;
  status: AgentComputerCardStatus;
  /** A small picture of its screen. Absent where the host sends none: the card then shows a monitor. */
  thumbnailUrl?: string | undefined;
  /** Opens the live view. Absent where this person cannot open it: the row then only shows the status. */
  onOpen?: ((trigger: HTMLButtonElement) => void) | undefined;
  /** The live view is on its way. */
  busy?: boolean | undefined;
}

/**
 * The agent's cloud computer in the details pane, as Grok Bot shows "Bot's computer": its name, its
 * status and a small screen. The row opens the live view.
 */
export function AgentComputerCard(props: AgentComputerCardProps) {
  const { t } = useText();
  const status = () => t(STATUS_LABEL[props.status]);
  return (
    <SettingsLinkGroup inset title={t("chat.computerCard.section")} class="agent-computer-card-group">
      <Button
        variant="ghost"
        type="button"
        class="agent-computer-card"
        data-status={props.status}
        disabled={!props.onOpen || props.busy}
        aria-label={t("chat.computerCard.open", { name: props.agentName, status: status() })}
        onClick={(event) => props.onOpen?.(event.currentTarget)}
      >
        <span class="agent-computer-card-text">
          <span class="agent-computer-card-title ui-text-truncate">
            {t("chat.computerCard.title", { name: props.agentName })}
          </span>
          <span class="agent-computer-card-status">
            <span class="agent-computer-card-dot" aria-hidden="true" />
            {status()}
          </span>
        </span>
        <span class="agent-computer-card-thumb" aria-hidden="true">
          <Show when={props.thumbnailUrl} fallback={<Monitor />}>
            {(url) => <img src={url()} alt={t("chat.computerCard.thumbnail", { name: props.agentName })} />}
          </Show>
        </span>
      </Button>
    </SettingsLinkGroup>
  );
}
