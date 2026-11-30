import type { OnePasswordMachine, OnePasswordMachineState, OnePasswordMachines } from "@pokebots/contracts/ipc";
import type { AppTextKey } from "@pokebots/i18n";
import {
  Button,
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
import { createSignal, For, onSettled, Show } from "solid-js";
import { useText } from "../../text";

export interface OnePasswordMachinesSectionProps {
  /** Shows the list when the section first appears. The user can fold it. */
  initiallyOpen?: boolean | undefined;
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

/** A server that this computer cannot set up now, whatever the reason. */
function unavailable(machine: OnePasswordMachine): boolean {
  return machine.state === "member" || machine.state === "offline" || machine.state === "needs-update";
}

/**
 * "Your machines" on this computer's 1Password page: one summary line and one button for the joined
 * servers that the user owns or manages. The list, with a read-only service account for each server,
 * is behind "Show machines". The component gets the list only; no token comes to the page. A server
 * that this computer cannot set up shows why.
 */
export function OnePasswordMachinesSection(props: OnePasswordMachinesSectionProps) {
  const { t } = useText();
  onSettled(() => props.onWatch());
  const [open, setOpen] = createSignal(props.initiallyOpen === true);
  const settable = () => props.machines.machines.filter((machine) => !unavailable(machine));
  const done = () => settable().filter((machine) => machine.state === "connected").length;
  const others = () => props.machines.machines.length - settable().length;
  const canConnectAny = () =>
    props.machines.machines.some((machine) => machine.state === "not-set-up" || machine.state === "failed");
  const settingUp = () => props.machines.machines.some((machine) => machine.state === "setting-up");
  return (
    <SettingsSection class="onepassword-machines" title={t("connector.onePassword.machinesTitle")}>
      <ItemGroup class="settings-modal-card">
        <Item class="settings-modal-row">
          <ItemContent>
            <ItemTitle aria-live="polite">
              <Show when={props.machines.machines.length > 0} fallback={t("connector.onePassword.machinesEmpty")}>
                <Show
                  when={settable().length > 0}
                  fallback={t("connector.onePassword.machinesOthers", { count: others() })}
                >
                  {t("connector.onePassword.machinesSummary", { done: done(), count: settable().length })}
                </Show>
              </Show>
            </ItemTitle>
            <Show when={settable().length > 0 && others() > 0}>
              <ItemDescription>{t("connector.onePassword.machinesOthers", { count: others() })}</ItemDescription>
            </Show>
          </ItemContent>
          <Show when={props.machines.machines.length > 0}>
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
              <Show when={canConnectAny() || settingUp()}>
                <Button
                  type="button"
                  size="sm"
                  loading={settingUp()}
                  disabled={props.busy || settingUp()}
                  onClick={() => props.onConnectAll()}
                >
                  {t("connector.onePassword.machinesSetUpAll")}
                </Button>
              </Show>
            </ItemActions>
          </Show>
        </Item>
        <Show when={open()}>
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
        </Show>
      </ItemGroup>
      <Show when={open()}>
        <Text class="integration-card-note" variant="caption" tone="muted">
          {t("connector.onePassword.machinesShareNote")}
        </Text>
      </Show>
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
