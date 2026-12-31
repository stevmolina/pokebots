import type { ServerSummary } from "@pokebots/contracts/ipc";
import { Button, ChevronRight } from "@pokebots/ui";
import { MACHINE_STATE_LABEL } from "@pokebots/ui/features/servers/MachinesPage";
import { ServerMark } from "@pokebots/ui/features/servers/ServerRail";
import { useText } from "@pokebots/ui/text";
import { createUniqueId, For, Show } from "solid-js";
import type { MachineProblem, MachineSetup, MachineToolId } from "./machine-setup";

export interface SettingsMachinesTabProps {
  machines: readonly ServerSummary[];
  /** Opens the settings of one machine inside the same modal. */
  onOpenMachine: (serverId: string) => void;
  /** The accounts and tools of an online machine. Without it, a row shows the state only. */
  setup?: ((serverId: string) => MachineSetup | undefined) | undefined;
  /**
   * The action that opens where the user fixes a problem of this machine. Undefined: this account
   * cannot fix it from here, so the row shows the problem with no button.
   */
  fix?: ((machine: ServerSummary, problem: MachineProblem) => (() => void) | undefined) | undefined;
}

const PROVIDER_PROBLEM_TEXT = {
  signIn: "server.machines.setup.signIn",
  notInstalled: "server.machines.setup.notInstalled",
  outdated: "server.machines.setup.outdated",
  unavailable: "server.machines.setup.unavailable",
} as const;

/** Product names, which no language translates. */
const TOOL_NAMES: Record<Exclude<MachineToolId, "cloudComputers">, string> = {
  github: "GitHub",
  slack: "Slack",
  discord: "Discord",
  telegram: "Telegram",
  whatsapp: "WhatsApp",
};

/**
 * The Machines section of the settings: one row per machine, with its state, its AI accounts and its
 * tools. A row opens the settings of that machine in the modal, where the sections of the machine
 * replace the list.
 */
export function SettingsMachinesTab(props: SettingsMachinesTabProps) {
  return (
    <div class="settings-machines">
      <ul class="settings-machines-list">
        <For each={props.machines} keyed={(machine) => machine.id}>
          {(machine) => (
            <MachineRow machine={machine()} onOpen={props.onOpenMachine} setup={props.setup} fix={props.fix} />
          )}
        </For>
      </ul>
    </div>
  );
}

function MachineRow(props: {
  machine: ServerSummary;
  onOpen: SettingsMachinesTabProps["onOpenMachine"];
  setup: SettingsMachinesTabProps["setup"];
  fix: SettingsMachinesTabProps["fix"];
}) {
  const { t } = useText();
  const describedBy = createUniqueId();
  const online = () => props.machine.state === "online";
  const ready = () => {
    const setup = online() ? props.setup?.(props.machine.id) : undefined;
    return setup?.status === "ready" ? setup : undefined;
  };
  const toolName = (tool: MachineToolId) =>
    tool === "cloudComputers" ? t("server.cloudComputers.title") : TOOL_NAMES[tool];
  const list = (names: readonly string[]) => names.join(t("format.list.separator"));
  const aiLine = (ai: readonly string[] | null) => {
    if (ai === null) return t("server.machines.setup.aiUnknown");
    return ai.length > 0 ? t("server.machines.setup.ai", { names: list(ai) }) : t("server.machines.setup.noAi");
  };
  const toolsLine = (tools: Extract<MachineSetup, { status: "ready" }>["tools"]) => {
    if (tools.checked === "none") return t("server.machines.setup.toolsUnknown");
    const line =
      tools.connected.length > 0
        ? t("server.machines.setup.tools", { names: list(tools.connected.map(toolName)) })
        : t("server.machines.setup.noTools");
    // "None connected" is true only when each tool was read.
    if (tools.checked === "all") return line;
    return tools.connected.length > 0
      ? `${line} · ${t("server.machines.setup.toolsPartial")}`
      : t("server.machines.setup.toolsUnknown");
  };
  const problemText = (problem: MachineProblem) => {
    if (problem.kind === "no-provider") return t("server.machines.setup.noProvider");
    if (problem.kind === "tool") return t("server.machines.setup.reconnect", { name: toolName(problem.tool) });
    return t(PROVIDER_PROBLEM_TEXT[problem.state], { name: problem.name });
  };
  return (
    <li>
      <Button
        variant="ghost"
        type="button"
        class="settings-machine-row"
        aria-label={t("server.machines.settings", { name: props.machine.name })}
        aria-describedby={describedBy}
        onClick={() => props.onOpen(props.machine.id)}
      >
        <span class="server-menu-mark settings-machine-mark" aria-hidden="true">
          <ServerMark server={props.machine} />
        </span>
        <span class="settings-machine-text">
          <span class="settings-machine-name">{props.machine.name}</span>
          <span id={describedBy} class="settings-machine-details">
            <span class="settings-machine-state">
              <span class="settings-machine-dot" data-online={online() ? "" : undefined} aria-hidden="true" />
              {t(MACHINE_STATE_LABEL[props.machine.state])}
              <Show when={props.machine.kind === "local"}>
                {" · "}
                {t("server.machines.thisComputer")}
              </Show>
            </span>
            <Show when={props.setup}>
              <Show
                when={online()}
                fallback={<span class="settings-machine-line">{t("server.machines.setup.offline")}</span>}
              >
                <Show
                  when={ready()}
                  fallback={<span class="settings-machine-line">{t("server.machines.setup.checking")}</span>}
                >
                  {(setup) => (
                    <>
                      <span class="settings-machine-line">{aiLine(setup().ai)}</span>
                      <span class="settings-machine-line">{toolsLine(setup().tools)}</span>
                    </>
                  )}
                </Show>
              </Show>
            </Show>
          </span>
        </span>
        <ChevronRight class="settings-machine-chevron" aria-hidden="true" />
      </Button>
      <For each={ready()?.problems ?? []}>
        {(problem) => (
          <div class="settings-machine-problem">
            <span>{problemText(problem)}</span>
            <Show when={props.fix?.(props.machine, problem)}>
              {(fix) => (
                <Button
                  variant="secondary"
                  type="button"
                  size="sm"
                  aria-label={`${t("provider.action.reconnect")}: ${problemText(problem)} (${props.machine.name})`}
                  onClick={() => fix()()}
                >
                  {t("provider.action.reconnect")}
                </Button>
              )}
            </Show>
          </div>
        )}
      </For>
    </li>
  );
}
