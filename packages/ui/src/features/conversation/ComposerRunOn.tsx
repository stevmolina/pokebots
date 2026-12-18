import { Button, buttonVariants, Check, DropdownMenu, Laptop, Server } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { For, Show } from "solid-js";

/** Which of the agent programs the machine can run now. Missing on a host from before runners v2. */
export interface RunOnReadiness {
  claude: boolean;
  codex: boolean;
  github: boolean;
}

/** The load the machine last reported. Missing on a host from before runners v2. */
export interface RunOnLoad {
  /** Percent, 0 to 100. Null when the machine does not report it. */
  cpuPercent: number | null;
  /** Bytes free for programs. Null when the machine does not report it. */
  memoryAvailableBytes: number | null;
  /** Bytes free on disk. Null when the machine does not report it. */
  diskFreeBytes: number | null;
  runningThreads: number;
  maxThreads: number;
}

/** One machine that can run a session: the home server, or a member's own computer or server. */
export interface RunOnMachine {
  id: string;
  name: string;
  kind: "home" | "computer";
  /** False for a runner that is off now: the menu shows it greyed, and it cannot be chosen. */
  online: boolean;
  /** A runner on a hosted server, or on a member's own computer. Missing on a host from before runners v2. */
  machineKind?: "server" | "desktop" | undefined;
  /** Who may read the bot's tools through this runner. Missing on a host from before runners v2. */
  trust?: "strict" | "owner-server" | undefined;
  readiness?: RunOnReadiness | undefined;
  load?: RunOnLoad | undefined;
  /** True while the machine stays overloaded or at its thread limit. Missing before runners v2. */
  busy?: boolean | undefined;
  /**
   * The quieter machine the home suggests while this one is busy. `"home"` names the home server.
   * Missing when the home suggests no move. Never followed without the person's click.
   */
  suggestedMachineId?: string | undefined;
}

/** One paired independent server: its own host, opened in a browser, never a runner choice. */
export interface RunOnIndependentServer {
  id: string;
  url: string;
}

export interface ComposerRunOnProps {
  /** The home and each runner that the member may choose. The menu shows only when there is more than the home. */
  machines: readonly RunOnMachine[];
  /** Paired independent servers: links to their owner browser clients, not runner choices. */
  independentServers?: readonly RunOnIndependentServer[] | undefined;
  /** Opens an independent server in the user's browser. Only the platform adapter opens links. */
  onOpenIndependent?: ((url: string) => void) | undefined;
  /** The id of the machine that the session runs on. Null means the home. */
  current: string | null;
  /** A turn of the session runs: the session cannot move now. */
  busy: boolean;
  /** The session has no message yet, so a choice only sets where it starts. */
  fresh?: boolean | undefined;
  /** Reads the machines again. It runs when the row shows and when the menu opens. */
  onRefresh: () => void;
  /** Chooses a machine. Null returns the session to the home. */
  onChange: (runOn: string | null) => void;
}

/** A server icon for the home and for server runners, a laptop for computers and desktops. */
function MachineIcon(props: { machine: RunOnMachine | undefined }) {
  const server = () =>
    props.machine === undefined || props.machine.kind === "home" || props.machine.machineKind === "server";
  return (
    <Show when={!server()} fallback={<Server aria-hidden="true" />}>
      <Laptop aria-hidden="true" />
    </Show>
  );
}

/**
 * The "Run on" icon button in a message box's action row. It names the machine that runs the agent process of this
 * session. The agent and its history stay on the home server.
 */
export function ComposerRunOn(props: ComposerRunOnProps) {
  const { t, format } = useText();
  const label = (machine: RunOnMachine) => (machine.kind === "home" ? t("composer.runOn.home") : machine.name);
  const isCurrent = (machine: RunOnMachine) =>
    machine.kind === "home" ? props.current === null || props.current === machine.id : props.current === machine.id;
  const current = () => props.machines.find(isCurrent);
  const removed = () => props.current !== null && current() === undefined;
  const currentLabel = () => {
    const machine = current();
    return machine ? label(machine) : (props.current ?? t("composer.runOn.home"));
  };
  /** Under a machine's name: which programs are ready, and the load it reported. */
  const detail = (machine: RunOnMachine) => {
    if (!machine.online) return undefined;
    const parts: string[] = [];
    const lines: string[] = [];
    if (machine.readiness) {
      const readiness = machine.readiness;
      const tool = (ready: boolean, name: string) =>
        t(ready ? "composer.runOn.toolReady" : "composer.runOn.toolNotReady", { name });
      lines.push(
        [tool(readiness.claude, "Claude"), tool(readiness.codex, "Codex"), tool(readiness.github, "GitHub")].join(
          " · ",
        ),
      );
    }
    if (machine.load) {
      const load = machine.load;
      if (load.cpuPercent !== null)
        parts.push(t("composer.runOn.cpu", { value: format.percent(load.cpuPercent / 100) }));
      if (load.memoryAvailableBytes !== null)
        parts.push(t("composer.runOn.memoryFree", { value: format.fileSize(load.memoryAvailableBytes) }));
      if (load.diskFreeBytes !== null)
        parts.push(t("composer.runOn.diskFree", { value: format.fileSize(load.diskFreeBytes) }));
      parts.push(t("composer.runOn.threads", { running: load.runningThreads, max: load.maxThreads }));
    }
    if (parts.length > 0) lines.push(parts.join(" · "));
    return lines.length > 0 ? lines.join("\n") : undefined;
  };
  /**
   * The quieter machine the home suggests while the current one is busy. Shown, never followed, until
   * the person chooses it. Missing for a new session, whose choice only sets where it starts.
   */
  const suggestion = () => {
    if (props.fresh) return undefined;
    const machine = current();
    const targetId = machine?.busy ? machine.suggestedMachineId : undefined;
    if (!machine || !targetId) return undefined;
    const target = props.machines.find((candidate) => candidate.id === targetId);
    if (!target || target.id === machine.id || !target.online) return undefined;
    return { machine, target };
  };
  const choose = (machine: RunOnMachine) => {
    if (!isCurrent(machine)) props.onChange(machine.kind === "home" ? null : machine.id);
  };
  const independent = () => (props.onOpenIndependent ? (props.independentServers ?? []) : []);
  return (
    <Show when={props.machines.length > 1 || independent().length > 0}>
      <div class="composer-run-on">
        <DropdownMenu.Root
          placement="top-start"
          gutter={6}
          modal={false}
          onOpenChange={(open) => {
            if (open) props.onRefresh();
          }}
        >
          <DropdownMenu.Trigger
            class={`${buttonVariants({ variant: "ghost", size: "icon-sm" })} composer-run-on-trigger`}
            aria-label={`${t("composer.runOn.label")}: ${t("composer.runOn.current", { machine: currentLabel() })}`}
            title={t("composer.runOn.current", { machine: currentLabel() })}
          >
            <MachineIcon machine={current()} />
          </DropdownMenu.Trigger>
          <Show when={suggestion()}>
            {(suggested) => (
              <Button
                variant="ghost"
                size="xs"
                type="button"
                class="composer-run-on-suggest"
                disabled={props.busy}
                onClick={() => choose(suggested().target)}
                aria-label={t("composer.runOn.busySuggest", {
                  machine: label(suggested().machine),
                  target: label(suggested().target),
                })}
                title={t("composer.runOn.busySuggest", {
                  machine: label(suggested().machine),
                  target: label(suggested().target),
                })}
              >
                {t("composer.runOn.busySuggest", {
                  machine: label(suggested().machine),
                  target: label(suggested().target),
                })}
              </Button>
            )}
          </Show>
          <DropdownMenu.Portal>
            <DropdownMenu.Content class="composer-run-on-menu" aria-label={t("composer.runOn.menuTitle")}>
              <p class="ui-menu-label" aria-hidden="true">
                {t("composer.runOn.menuTitle")}
              </p>
              <Show when={props.busy}>
                <p class="composer-run-on-note" role="status">
                  {t("composer.runOn.busy")}
                </p>
              </Show>
              <Show when={removed()}>
                <p class="composer-run-on-note" role="status">
                  {t("composer.runOn.removed")}
                </p>
              </Show>
              <For each={props.machines} keyed={(machine) => machine.id}>
                {(machine) => (
                  <DropdownMenu.Item disabled={props.busy || !machine().online} onSelect={() => choose(machine())}>
                    <span class="ui-menu-check" data-checked={isCurrent(machine()) ? "" : undefined} aria-hidden="true">
                      <Show when={isCurrent(machine())}>
                        <Check />
                      </Show>
                    </span>
                    <MachineIcon machine={machine()} />
                    <span>
                      <span>{label(machine())}</span>
                      <Show when={detail(machine())}>
                        {(line) => <span class="composer-run-on-detail">{line()}</span>}
                      </Show>
                    </span>
                    <Show when={!machine().online}>
                      <span class="ui-menu-trailing">{t("composer.runOn.offline")}</span>
                    </Show>
                  </DropdownMenu.Item>
                )}
              </For>
              <DropdownMenu.Separator />
              <p class="composer-run-on-note">{t(props.fresh ? "composer.runOn.note" : "composer.runOn.switchNote")}</p>
              <Show when={independent().length > 0}>
                <DropdownMenu.Separator />
                <p class="ui-menu-label" aria-hidden="true">
                  {t("composer.runOn.independentTitle")}
                </p>
                <For each={independent()} keyed={(server) => server.id}>
                  {(server) => (
                    <DropdownMenu.Item onSelect={() => props.onOpenIndependent?.(server().url)}>
                      <Server aria-hidden="true" />
                      <span>{t("composer.runOn.openIndependent", { name: server().id })}</span>
                    </DropdownMenu.Item>
                  )}
                </For>
                <p class="composer-run-on-note">{t("composer.runOn.independentNote")}</p>
              </Show>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </Show>
  );
}
