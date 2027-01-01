import { DropdownMenu, Server } from "@pokebots/ui";
import { For, Show } from "solid-js";
import { useText } from "../../text";

/** Why a new agent cannot go to a computer. */
export type NewAgentMachineProblem = "offline" | "noAccount" | "noAnswer";

export interface NewAgentMachine {
  id: string;
  name: string;
  problem: NewAgentMachineProblem | null;
}

export interface NewAgentMachineChoice {
  machines: readonly NewAgentMachine[];
  /** The computer of the new agent. Null while Pokebots asks the computers, or when none can take it. */
  selectedId: string | null;
  finding: boolean;
  /** The user chose it, so it was not picked for them. */
  chosen: boolean;
  onSelect: (id: string) => void;
}

/** The computer of a new agent, on one line, with a way to change it. */
export function NewAgentMachineRow(props: { choice: NewAgentMachineChoice; disabled?: boolean | undefined }) {
  const { t } = useText();
  const selected = () => props.choice.machines.find((machine) => machine.id === props.choice.selectedId);
  /** The sentence around the name, so that the name can be strong in every language. */
  const sentence = () =>
    t(props.choice.chosen ? "agent.machine.chosen" : "agent.machine.picked", { name: "\u0000" }).split("\u0000");
  const reason = (machine: NewAgentMachine) =>
    machine.problem === "offline"
      ? t("agent.machine.offline", { name: machine.name })
      : machine.problem === "noAccount"
        ? t("agent.machine.noAccount", { name: machine.name })
        : t("agent.machine.noAnswer", { name: machine.name });
  const shortReason = (problem: NewAgentMachineProblem) =>
    problem === "offline"
      ? t("agent.machine.offlineShort")
      : problem === "noAccount"
        ? t("agent.machine.noAccountShort")
        : t("agent.machine.noAnswerShort");

  return (
    <Show
      when={!props.choice.finding}
      fallback={
        <p class="new-agent-machine" role="status">
          <Server class="new-agent-machine-icon" aria-hidden="true" />
          <span>{t("agent.machine.finding")}</span>
        </p>
      }
    >
      <Show
        when={selected()}
        fallback={
          <div class="new-agent-machine-none" role="alert">
            <p>{t("agent.machine.none")}</p>
            <ul>
              <For each={props.choice.machines} keyed={(machine) => machine.id}>
                {(machine) => <li>{reason(machine())}</li>}
              </For>
            </ul>
          </div>
        }
      >
        {(machine) => (
          <div class="new-agent-machine">
            <Server class="new-agent-machine-icon" aria-hidden="true" />
            <span role="status">
              {sentence()[0]}
              <strong>{machine().name}</strong>
              {sentence()[1]}
            </span>
            <DropdownMenu.Root placement="top-end" gutter={6}>
              <DropdownMenu.Trigger
                type="button"
                class="new-agent-machine-change"
                disabled={props.disabled}
                aria-label={t("agent.machine.label")}
              >
                {t("agent.machine.change")}
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content class="new-agent-machine-menu" aria-label={t("agent.machine.label")}>
                  <For each={props.choice.machines} keyed={(option) => option.id}>
                    {(option) => (
                      <DropdownMenu.Item
                        disabled={option().problem !== null}
                        aria-current={option().id === props.choice.selectedId ? "true" : undefined}
                        onSelect={() => props.choice.onSelect(option().id)}
                      >
                        <span>{option().name}</span>
                        <Show when={option().problem}>
                          {(problem) => <span class="ui-menu-trailing">{shortReason(problem())}</span>}
                        </Show>
                      </DropdownMenu.Item>
                    )}
                  </For>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        )}
      </Show>
    </Show>
  );
}
