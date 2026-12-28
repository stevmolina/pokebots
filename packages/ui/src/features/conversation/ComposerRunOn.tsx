import { HOME_MACHINE_ID } from "@pokebots/contracts/ipc";
import { SESSION_RUNNER_NO_THREAD_LIMIT } from "@pokebots/contracts/team-protocol/session-runner-v2";
import { buttonVariants, Check, ChevronDown, DropdownMenu, Laptop, Server, Sparkles } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createSignal, createUniqueId, For, Show } from "solid-js";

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
  /** The home and each runner that the member may choose. */
  machines: readonly RunOnMachine[];
  /** Paired independent servers: links to their owner browser clients, not runner choices. */
  independentServers?: readonly RunOnIndependentServer[] | undefined;
  /** Opens an independent server in the user's browser. Only the platform adapter opens links. */
  onOpenIndependent?: ((url: string) => void) | undefined;
  /** The id of the machine that the session runs on. Null means the home. */
  current: string | null;
  /** A draft can choose Auto. A started chat shows the machine Auto chose. */
  auto?: { mode: "draft"; selected: boolean; onChoose: () => void } | { mode: "pinned"; waiting?: boolean } | undefined;
  /** A turn of the session runs: the session cannot move now. */
  busy: boolean;
  /** The session has no message yet, so a choice only sets where it starts. */
  fresh?: boolean | undefined;
  /** Reads the machines again. It runs when the row shows and when the menu opens. */
  onRefresh: () => void;
  /** Chooses a machine. Null returns the session to the home. */
  onChange: (runOn: string | null) => void;
}

const DEFAULT_HOME: RunOnMachine = { id: HOME_MACHINE_ID, name: "", kind: "home", online: true };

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
  const machines = () =>
    props.auto && !props.machines.some((machine) => machine.kind === "home")
      ? [DEFAULT_HOME, ...props.machines]
      : props.machines;
  const autoSelected = () => props.auto?.mode === "draft" && props.auto.selected;
  const autoPinned = () => props.auto?.mode === "pinned";
  const isCurrent = (machine: RunOnMachine) =>
    machine.kind === "home" ? props.current === null || props.current === machine.id : props.current === machine.id;
  const current = () => machines().find(isCurrent);
  const removed = () => !autoSelected() && props.current !== null && current() === undefined;
  const machineChecked = (machine: RunOnMachine) => !autoSelected() && !autoPinned() && isCurrent(machine);
  const autoLabel = () => {
    if (props.auto?.mode !== "pinned" || (props.auto.waiting && props.current === null))
      return t("composer.runOn.auto");
    const machine = current()?.name || props.current || t("composer.runOn.home");
    return t("composer.runOn.autoMachine", { machine });
  };
  const currentLabel = () => {
    if (autoSelected() || autoPinned()) return autoLabel();
    const machine = current();
    return machine ? label(machine) : (props.current ?? t("composer.runOn.home"));
  };
  const [expanded, setExpanded] = createSignal(false);
  const noteId = createUniqueId();
  const toggleNote = () => {
    const open = !expanded();
    setExpanded(open);
    if (open) requestAnimationFrame(() => document.getElementById(noteId)?.scrollIntoView({ block: "nearest" }));
  };
  const status = (machine: RunOnMachine) => {
    if (!machine.online) return { text: t("composer.runOn.offline"), warning: false };
    const tools = machine.readiness;
    if (!tools) return undefined;
    const missing: string[] = [];
    if (!tools.claude) missing.push("Claude");
    if (!tools.codex) missing.push("Codex");
    if (!tools.github) missing.push("GitHub");
    return missing.length
      ? { text: t("composer.runOn.unavailable", { name: format.list(missing) }), warning: true }
      : { text: t("composer.runOn.allReady"), warning: false };
  };
  const space = (bytes: number | null) => (bytes === null ? "–" : format.fileSize(bytes));
  const cpu = (percent: number | null) => (percent === null ? "–" : format.percent(percent / 100));
  const chats = ({ runningThreads, maxThreads }: RunOnLoad) =>
    maxThreads >= SESSION_RUNNER_NO_THREAD_LIMIT
      ? t("composer.runOn.running", { count: runningThreads })
      : t("composer.runOn.threads", { running: runningThreads, max: maxThreads });
  const hasSpace = () =>
    props.machines.some(
      ({ online, load }) => online && load && (load.memoryAvailableBytes !== null || load.diskFreeBytes !== null),
    );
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
  const suggestionText = () => {
    const suggested = suggestion();
    return suggested
      ? t("composer.runOn.busySuggest", { machine: label(suggested.machine), target: label(suggested.target) })
      : undefined;
  };
  const choose = (machine: RunOnMachine) => {
    if (autoSelected() || autoPinned() || !isCurrent(machine))
      props.onChange(machine.kind === "home" ? null : machine.id);
  };
  const chooseAuto = () => {
    const auto = props.auto;
    if (auto?.mode === "draft" && !auto.selected) auto.onChoose();
  };
  const independent = () => (props.onOpenIndependent ? (props.independentServers ?? []) : []);
  const canChooseMachine = () => machines().length > 1 || (machines().length > 0 && removed());
  return (
    <Show when={props.auto || canChooseMachine() || independent().length > 0}>
      <div class="composer-run-on">
        <DropdownMenu.Root
          placement="top-start"
          gutter={6}
          modal={false}
          onOpenChange={(open) => {
            if (open) props.onRefresh();
            else setExpanded(false);
          }}
        >
          <DropdownMenu.Trigger
            class={`${buttonVariants({ variant: "ghost", size: "icon-sm" })} composer-run-on-trigger`}
            aria-label={[
              `${t("composer.runOn.label")}: ${t("composer.runOn.current", { machine: currentLabel() })}`,
              suggestionText(),
            ]
              .filter(Boolean)
              .join(". ")}
            title={suggestionText() ?? t("composer.runOn.current", { machine: currentLabel() })}
          >
            <Show when={autoSelected()} fallback={<MachineIcon machine={current()} />}>
              <Sparkles aria-hidden="true" />
            </Show>
            <Show when={suggestion()}>
              <span class="composer-run-on-dot" aria-hidden="true" />
            </Show>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content class="composer-run-on-menu" aria-label={t("composer.runOn.menuTitle")}>
              <p class="ui-menu-label" aria-hidden="true">
                {t("composer.runOn.menuTitle")}
              </p>
              <Show when={props.auto}>
                <DropdownMenu.Item
                  class="composer-run-on-machine"
                  aria-current={autoSelected() || autoPinned() ? "true" : undefined}
                  disabled={props.busy || autoPinned()}
                  onSelect={chooseAuto}
                >
                  <Sparkles aria-hidden="true" />
                  <span class="composer-run-on-heading">
                    <span class="composer-run-on-name" title={autoLabel()}>
                      {autoLabel()}
                    </span>
                    <Show when={autoPinned()}>
                      <span class="composer-run-on-status">{t("composer.runOn.pinned")}</span>
                    </Show>
                    <Show when={autoSelected() || autoPinned()}>
                      <Check aria-hidden="true" />
                    </Show>
                  </span>
                  <Show when={!autoPinned()}>
                    <span class="composer-run-on-auto-description">{t("composer.runOn.autoDescription")}</span>
                  </Show>
                </DropdownMenu.Item>
              </Show>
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
              <Show when={suggestion()}>
                {(suggested) => (
                  <>
                    <DropdownMenu.Item
                      class="composer-run-on-suggest"
                      disabled={props.busy}
                      onSelect={() => choose(suggested().target)}
                    >
                      <span class="composer-run-on-dot" aria-hidden="true" />
                      <span>{suggestionText()}</span>
                    </DropdownMenu.Item>
                    <DropdownMenu.Separator />
                  </>
                )}
              </Show>
              <For each={machines()} keyed={(machine) => machine.id}>
                {(machine) => (
                  <DropdownMenu.Item
                    class="composer-run-on-machine"
                    aria-current={machineChecked(machine()) ? "true" : undefined}
                    disabled={props.busy || !machine().online}
                    onSelect={() => choose(machine())}
                  >
                    <MachineIcon machine={machine()} />
                    <span class="composer-run-on-heading">
                      <span class="composer-run-on-name" title={label(machine())}>
                        {label(machine())}
                      </span>
                      <Show when={status(machine())}>
                        {(state) => (
                          <span class="composer-run-on-status" data-warning={state().warning ? "" : undefined}>
                            {state().text}
                          </span>
                        )}
                      </Show>
                      <Show when={machineChecked(machine())}>
                        <Check aria-hidden="true" />
                      </Show>
                    </span>
                    <Show when={machine().online && machine().load}>
                      {(load) => (
                        <span class="composer-run-on-detail">
                          <span>{t("composer.runOn.cpu", { value: cpu(load().cpuPercent) })}</span>
                          <span>{t("composer.runOn.memoryFree", { value: space(load().memoryAvailableBytes) })}</span>
                          <span>{t("composer.runOn.diskFree", { value: space(load().diskFreeBytes) })}</span>
                          <span>{chats(load())}</span>
                        </span>
                      )}
                    </Show>
                  </DropdownMenu.Item>
                )}
              </For>
              <DropdownMenu.Separator />
              <Show when={!props.fresh && canChooseMachine()}>
                <p class="composer-run-on-note">{t("composer.runOn.moveFiles")}</p>
              </Show>
              <div class="composer-run-on-footer">
                <Show when={hasSpace()}>
                  <span>{t("composer.runOn.freeSpace")}</span>
                </Show>
                <DropdownMenu.Item
                  class="composer-run-on-disclosure"
                  closeOnSelect={false}
                  aria-expanded={expanded() ? "true" : "false"}
                  aria-controls={noteId}
                  aria-describedby={expanded() ? noteId : undefined}
                  onSelect={toggleNote}
                >
                  {t("composer.runOn.whatMoves")}
                  <ChevronDown aria-hidden="true" />
                </DropdownMenu.Item>
              </div>
              <p id={noteId} hidden={!expanded()} class="composer-run-on-note">
                {t(props.fresh ? "composer.runOn.note" : "composer.runOn.switchNote")}
              </p>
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
