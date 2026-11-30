import type { OnePasswordMachine, OnePasswordMachineState, OnePasswordMachines } from "@pokebots/contracts/ipc";
import type { AppTextKey } from "@pokebots/i18n";
import {
  Button,
  Check,
  CircleAlert,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  Server,
  SettingsSection,
  SwitchField,
  Text,
} from "@pokebots/ui";
import { createSignal, For, Match, onSettled, Show, Switch } from "solid-js";
import { useText } from "../../text";

/** `default` is today's list. The others are simpler layouts of the same data and actions. */
export type OnePasswordMachinesVariant = "default" | "quiet" | "summary" | "chips";

export interface OnePasswordMachinesSectionProps {
  variant?: OnePasswordMachinesVariant | undefined;
  machines: OnePasswordMachines;
  /** True while a machine action runs. Every button waits for it. */
  busy: boolean;
  /** Reads the list while the section shows, and returns the stop. */
  onWatch: () => () => void;
  onConnect: (serverId: string) => void;
  onConnectAll: () => void;
  onRemove: (serverId: string) => void;
  onSetAutomatic: (automatic: boolean) => void;
}

/** The text of the states that need no detail. */
const STATE_TEXT = {
  "not-set-up": "connector.onePassword.machineNotSetUp",
  "setting-up": "connector.onePassword.machineSettingUp",
  member: "connector.onePassword.machineMember",
  offline: "connector.onePassword.machineOffline",
  "needs-update": "connector.onePassword.machineNeedsUpdate",
  checking: "connector.onePassword.machineChecking",
} as const satisfies Partial<Record<OnePasswordMachineState, AppTextKey>>;

/** A machine that Connect can set up now. */
function connectable(machine: OnePasswordMachine): boolean {
  return machine.state === "not-set-up" || machine.state === "failed" || machine.state === "removed";
}

/**
 * "Your machines" on this computer's 1Password page: each joined server that the user owns or
 * manages, with its own read-only service account. The component gets the list only; no token comes
 * to the page. A server that this computer cannot set up shows why.
 */
export function OnePasswordMachinesSection(props: OnePasswordMachinesSectionProps) {
  onSettled(() => props.onWatch());
  return (
    <Switch fallback={<DefaultMachines {...props} />}>
      <Match when={props.variant === "quiet"}>
        <QuietMachines {...props} />
      </Match>
      <Match when={props.variant === "summary"}>
        <SummaryMachines {...props} />
      </Match>
      <Match when={props.variant === "chips"}>
        <ChipsMachines {...props} />
      </Match>
    </Switch>
  );
}

/** A server that this computer cannot set up now, whatever the reason. */
function unavailable(machine: OnePasswordMachine): boolean {
  return machine.state === "member" || machine.state === "offline" || machine.state === "needs-update";
}

function canConnectAny(machines: OnePasswordMachines): boolean {
  return machines.machines.some((machine) => machine.state === "not-set-up" || machine.state === "failed");
}

/** The short status of one machine, for layouts that have no room for a sentence. */
function useShortStatus() {
  const { t } = useText();
  return (machine: OnePasswordMachine): string => {
    switch (machine.state) {
      case "connected":
        return machine.loginCount === null
          ? t("connector.onePassword.machineConnectedNoCount")
          : t("connector.onePassword.machineConnected", { count: machine.loginCount });
      case "failed":
        return t("connector.onePassword.machineFailed", { reason: "" }).replace(/:\s*$/, "");
      case "removed":
        return t("connector.onePassword.machineRemove");
      case "not-set-up":
      case "setting-up":
      case "member":
      case "offline":
      case "needs-update":
      case "checking":
        return t(STATE_TEXT[machine.state]);
    }
  };
}

/** The follow-up text that a short status cannot carry: why it failed, and how to revoke a removed account. */
function useLongDetail() {
  const { t, sourceText } = useText();
  return (machine: OnePasswordMachine): string | null => {
    if (machine.state === "failed") {
      return t("connector.onePassword.machineFailed", { reason: sourceText(machine.error ?? "") });
    }
    if (machine.state === "removed") {
      return t("connector.onePassword.machineRemoved", { name: machine.serviceAccountName ?? "" });
    }
    return null;
  };
}

function MachineAction(props: {
  machine: OnePasswordMachine;
  busy: boolean;
  onConnect: () => void;
  onRemove: () => void;
}) {
  const { t } = useText();
  return (
    <>
      <Show when={connectable(props.machine)}>
        <Button type="button" size="sm" variant="outline" disabled={props.busy} onClick={() => props.onConnect()}>
          {t("connector.onePassword.machineConnect")}
        </Button>
      </Show>
      <Show when={props.machine.state === "setting-up"}>
        <Button type="button" size="sm" variant="outline" loading disabled>
          {t("connector.onePassword.machineConnect")}
        </Button>
      </Show>
      <Show when={props.machine.state === "connected"}>
        <Button type="button" size="sm" variant="ghost" disabled={props.busy} onClick={() => props.onRemove()}>
          {t("connector.onePassword.machineRemove")}
        </Button>
      </Show>
    </>
  );
}

/** A. One line per machine. The automatic switch is the only control in the header. */
function QuietMachines(props: OnePasswordMachinesSectionProps) {
  const { t } = useText();
  const status = useShortStatus();
  const detail = useLongDetail();
  const usable = () => props.machines.machines.filter((machine) => !unavailable(machine));
  const hidden = () => props.machines.machines.filter(unavailable).length;
  return (
    <SettingsSection
      class="onepassword-machines onepassword-machines-quiet"
      title={t("connector.onePassword.machinesTitle")}
    >
      <ItemGroup class="settings-modal-card">
        <SwitchField
          checked={props.machines.automatic}
          disabled={props.busy}
          onChange={(checked) => props.onSetAutomatic(checked)}
          label={t("connector.onePassword.machinesAutomatic")}
        />
        <For each={usable()} keyed={(machine) => machine.serverId}>
          {(machine) => (
            <Item class="settings-modal-row onepassword-machine onepassword-machine-line" data-state={machine().state}>
              <span class="onepassword-machine-dot" aria-hidden="true" />
              <ItemContent>
                <ItemTitle>{machine().name}</ItemTitle>
                <Show when={detail(machine())}>
                  {(text) => <ItemDescription aria-live="polite">{text()}</ItemDescription>}
                </Show>
              </ItemContent>
              <Show when={detail(machine()) === null}>
                <Text class="onepassword-machine-status" variant="caption" tone="muted" aria-live="polite">
                  {status(machine())}
                </Text>
              </Show>
              <ItemActions>
                <MachineAction
                  machine={machine()}
                  busy={props.busy}
                  onConnect={() => props.onConnect(machine().serverId)}
                  onRemove={() => props.onRemove(machine().serverId)}
                />
              </ItemActions>
            </Item>
          )}
        </For>
        <Show when={props.machines.machines.length === 0}>
          <Item class="settings-modal-row">
            <ItemContent>
              <ItemDescription>{t("connector.onePassword.machinesEmpty")}</ItemDescription>
            </ItemContent>
          </Item>
        </Show>
        <Show when={hidden() > 0}>
          <Item class="settings-modal-row">
            <ItemContent>
              <ItemDescription>{t("connector.onePassword.machinesOthers", { count: hidden() })}</ItemDescription>
            </ItemContent>
          </Item>
        </Show>
      </ItemGroup>
    </SettingsSection>
  );
}

/** B. One summary line and one button. The list is behind "Show machines". */
function SummaryMachines(props: OnePasswordMachinesSectionProps) {
  const { t } = useText();
  const [open, setOpen] = createSignal(false);
  const done = () => props.machines.machines.filter((machine) => machine.state === "connected").length;
  return (
    <SettingsSection
      class="onepassword-machines onepassword-machines-summary"
      title={t("connector.onePassword.machinesTitle")}
    >
      <ItemGroup class="settings-modal-card">
        <Item class="settings-modal-row">
          <ItemContent>
            <ItemTitle aria-live="polite">
              {t("connector.onePassword.machinesSummary", { done: done(), total: props.machines.machines.length })}
            </ItemTitle>
          </ItemContent>
          <ItemActions>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-expanded={open() ? "true" : "false"}
              onClick={() => setOpen(!open())}
            >
              {open() ? t("connector.onePassword.machinesHide") : t("connector.onePassword.machinesShow")}
            </Button>
            <Button
              type="button"
              size="sm"
              loading={props.busy}
              disabled={!canConnectAny(props.machines)}
              onClick={() => props.onConnectAll()}
            >
              {t("connector.onePassword.machinesSetUpAll")}
            </Button>
          </ItemActions>
        </Item>
        <Show when={open()}>
          <SwitchField
            checked={props.machines.automatic}
            disabled={props.busy}
            onChange={(checked) => props.onSetAutomatic(checked)}
            label={t("connector.onePassword.machinesAutomatic")}
          />
          <For each={props.machines.machines} keyed={(machine) => machine.serverId}>
            {(machine) => (
              <MachineRow
                machine={machine()}
                busy={props.busy}
                onConnect={() => props.onConnect(machine().serverId)}
                onRemove={() => props.onRemove(machine().serverId)}
              />
            )}
          </For>
        </Show>
      </ItemGroup>
    </SettingsSection>
  );
}

/** C. Each machine is a chip with a status icon. The chosen chip shows its status and action. */
function ChipsMachines(props: OnePasswordMachinesSectionProps) {
  const { t } = useText();
  const status = useShortStatus();
  const detail = useLongDetail();
  const [chosen, setChosen] = createSignal<string | null>(null);
  const current = () => props.machines.machines.find((machine) => machine.serverId === chosen()) ?? null;
  return (
    <SettingsSection
      class="onepassword-machines onepassword-machines-chips"
      title={t("connector.onePassword.machinesTitle")}
    >
      <ItemGroup class="settings-modal-card">
        <SwitchField
          checked={props.machines.automatic}
          disabled={props.busy}
          onChange={(checked) => props.onSetAutomatic(checked)}
          label={t("connector.onePassword.machinesAutomatic")}
        />
        <div class="onepassword-chips">
          <For each={props.machines.machines} keyed={(machine) => machine.serverId}>
            {(machine) => (
              <button
                type="button"
                class="onepassword-chip"
                data-state={machine().state}
                aria-pressed={chosen() === machine().serverId ? "true" : "false"}
                onClick={() => setChosen(chosen() === machine().serverId ? null : machine().serverId)}
              >
                <Show
                  when={machine().state === "connected"}
                  fallback={
                    <Show
                      when={machine().state === "not-set-up" || machine().state === "setting-up"}
                      fallback={<CircleAlert aria-hidden="true" />}
                    >
                      <Server aria-hidden="true" />
                    </Show>
                  }
                >
                  <Check aria-hidden="true" />
                </Show>
                {machine().name}
              </button>
            )}
          </For>
        </div>
        <Show when={props.machines.machines.length === 0}>
          <Item class="settings-modal-row">
            <ItemContent>
              <ItemDescription>{t("connector.onePassword.machinesEmpty")}</ItemDescription>
            </ItemContent>
          </Item>
        </Show>
        <Show when={current()}>
          {(machine) => (
            <Item class="settings-modal-row onepassword-machine" data-state={machine().state}>
              <ItemContent>
                <ItemTitle>{machine().name}</ItemTitle>
                <ItemDescription aria-live="polite">{detail(machine()) ?? status(machine())}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <MachineAction
                  machine={machine()}
                  busy={props.busy}
                  onConnect={() => props.onConnect(machine().serverId)}
                  onRemove={() => props.onRemove(machine().serverId)}
                />
              </ItemActions>
            </Item>
          )}
        </Show>
      </ItemGroup>
      <Text class="integration-card-note" variant="caption" tone="muted">
        {t("connector.onePassword.machinesShareNote")}
      </Text>
    </SettingsSection>
  );
}

function DefaultMachines(props: OnePasswordMachinesSectionProps) {
  const { t } = useText();
  const canConnectAll = () =>
    props.machines.machines.some((machine) => machine.state === "not-set-up" || machine.state === "failed");
  return (
    <SettingsSection
      class="onepassword-machines"
      title={t("connector.onePassword.machinesTitle")}
      description={t("connector.onePassword.machinesDescription")}
      actions={
        <Button
          type="button"
          size="sm"
          loading={props.busy}
          disabled={!canConnectAll()}
          onClick={() => props.onConnectAll()}
        >
          {t("connector.onePassword.connectAllMachines")}
        </Button>
      }
    >
      <ItemGroup class="settings-modal-card">
        <SwitchField
          checked={props.machines.automatic}
          disabled={props.busy}
          onChange={(checked) => props.onSetAutomatic(checked)}
          label={t("connector.onePassword.machinesAutomatic")}
          description={t("connector.onePassword.machinesAutomaticDescription")}
        />
        <For each={props.machines.machines} keyed={(machine) => machine.serverId}>
          {(machine) => (
            <MachineRow
              machine={machine()}
              busy={props.busy}
              onConnect={() => props.onConnect(machine().serverId)}
              onRemove={() => props.onRemove(machine().serverId)}
            />
          )}
        </For>
        <Show when={props.machines.machines.length === 0}>
          <Item class="settings-modal-row">
            <ItemContent>
              <ItemDescription>{t("connector.onePassword.machinesEmpty")}</ItemDescription>
            </ItemContent>
          </Item>
        </Show>
      </ItemGroup>
      <Text class="integration-card-note" variant="caption" tone="muted">
        {t("connector.onePassword.machinesShareNote")}
      </Text>
    </SettingsSection>
  );
}

function MachineRow(props: {
  machine: OnePasswordMachine;
  busy: boolean;
  onConnect: () => void;
  onRemove: () => void;
}) {
  const { t, sourceText } = useText();
  const description = () => {
    const machine = props.machine;
    switch (machine.state) {
      case "connected":
        return machine.loginCount === null
          ? t("connector.onePassword.machineConnectedNoCount")
          : t("connector.onePassword.machineConnected", { count: machine.loginCount });
      case "failed":
        // Main sends the reason in English; it shows in the reader's language.
        return t("connector.onePassword.machineFailed", { reason: sourceText(machine.error ?? "") });
      case "removed":
        return t("connector.onePassword.machineRemoved", { name: machine.serviceAccountName ?? "" });
      default:
        return t(STATE_TEXT[machine.state]);
    }
  };
  return (
    <Item class="settings-modal-row onepassword-machine" data-state={props.machine.state}>
      <ItemMedia>
        <Server aria-hidden="true" />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>{props.machine.name}</ItemTitle>
        <ItemDescription aria-live="polite">{description()}</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Show when={connectable(props.machine)}>
          <Button type="button" size="sm" variant="outline" disabled={props.busy} onClick={() => props.onConnect()}>
            {t("connector.onePassword.machineConnect")}
          </Button>
        </Show>
        <Show when={props.machine.state === "setting-up"}>
          <Button type="button" size="sm" variant="outline" loading disabled>
            {t("connector.onePassword.machineConnect")}
          </Button>
        </Show>
        <Show when={props.machine.state === "connected"}>
          <Button type="button" size="sm" variant="ghost" disabled={props.busy} onClick={() => props.onRemove()}>
            {t("connector.onePassword.machineRemove")}
          </Button>
        </Show>
      </ItemActions>
    </Item>
  );
}
