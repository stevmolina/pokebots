import {
  DISCONNECTED_ONEPASSWORD_CONNECTOR,
  type OnePasswordConnectorStatus,
  type OnePasswordMachine,
  type OnePasswordMachines,
  type OnePasswordSetup,
} from "@pokebots/contracts/ipc";
import { OnePasswordConnectorPanel } from "@pokebots/ui/features/settings/OnePasswordConnectorPanel";
import { OnePasswordMachinesSection } from "@pokebots/ui/features/settings/OnePasswordMachinesSection";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { SettledArgs } from "./settled-args";

const meta = {
  title: "Settings/OnePasswordConnectorPanel",
  component: OnePasswordConnectorPanel,
  parameters: { layout: "padded", a11y: { test: "error" } },
  render: (args) => <SettledArgs>{() => <OnePasswordConnectorPanel {...args} />}</SettledArgs>,
} satisfies Meta<typeof OnePasswordConnectorPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

const MISSING: OnePasswordSetup = { cli: "missing", cliVersion: null, canInstall: true, appIntegration: null };
const INSTALLED: OnePasswordSetup = { cli: "ready", cliVersion: "2.39.0", canInstall: true, appIntegration: false };
const READY: OnePasswordSetup = { ...INSTALLED, appIntegration: true };

const args = (status: Partial<OnePasswordConnectorStatus>, busy = false) => ({
  status: { ...DISCONNECTED_ONEPASSWORD_CONNECTOR, setup: MISSING, ...status },
  busy,
  onWatchSetup: fn(() => () => undefined),
  onCheckSetup: fn(),
  onInstallCli: fn(),
  onOpenApp: fn(),
  onConnect: fn(),
  onConnectWithToken: fn(),
  onCancel: fn(),
  onDisconnect: fn(),
});

/** Step 1: no CLI on this computer. */
export const CliMissing: Story = { args: args({}) };

export const CliInstalling: Story = { args: args({ setup: { ...MISSING, cli: "installing" } }) };

/** OpenBot has no CLI build for this computer, so the user installs it. */
export const CliManualInstall: Story = { args: args({ setup: { ...MISSING, canInstall: false } }) };

/** Step 2: the CLI is in place, and the 1Password app does not let it in yet. */
export const AppIntegrationOff: Story = { args: args({ setup: INSTALLED }) };

/** Step 3: everything is ready to create the shared vault. */
export const ReadyToConnect: Story = { args: args({ setup: READY }) };

/** The CLI waits for the user to approve it in the 1Password app. */
export const Connecting: Story = { args: args({ state: "connecting", setup: READY }, true) };

export const ChooseAccount: Story = {
  args: args({
    state: "choose-account",
    setup: READY,
    accounts: [
      { id: "personal", label: "ada@example.com (my.1password.com)" },
      { id: "work", label: "ada@example.org (example.1password.com)" },
    ],
  }),
};

export const Connected: Story = {
  args: args({ state: "connected", setup: READY, vaultNames: ["Shared with Pokebots"], loginCount: 3 }),
};

/** The login count has not arrived from 1Password. */
export const ConnectedLoading: Story = {
  args: args({ state: "connected", setup: READY, vaultNames: ["Shared with Pokebots"], loginCount: null }),
};

export const InstallFailed: Story = {
  args: args({
    error: "OpenBot could not install the 1Password CLI. Check the connection to the internet, then try again.",
  }),
};

/** A joined server connects with a service account token only, so the page shows no setup steps. */
export const HostTokenOnly: Story = { args: { ...args({}), hostName: "Studio" } };

export const HostTokenRejected: Story = {
  args: { ...args({ error: "1Password did not accept the service account token." }), hostName: "Studio" },
};

export const HostConnected: Story = {
  args: {
    ...args({ state: "connected", vaultNames: ["Shared with Pokebots"], loginCount: 3 }),
    hostName: "Studio",
  },
};

const machine = (serverId: string, name: string, rest: Partial<OnePasswordMachine>): OnePasswordMachine => ({
  serverId,
  name,
  state: "not-set-up",
  loginCount: null,
  serviceAccountName: null,
  error: null,
  ...rest,
});

const machinesArgs = (machines: OnePasswordMachines, busy = false) => ({
  ...args({ state: "connected", setup: READY, vaultNames: ["Shared with Pokebots"], loginCount: 3 }),
  machines: {
    machines,
    busy,
    onWatch: fn(() => () => undefined),
    onConnect: fn(),
    onConnectAll: fn(),
    onRemove: fn(),
    onSetAutomatic: fn(),
  },
});

/** This computer sets up the user's joined servers, each with its own read-only service account. */
export const MachinesInDifferentStates: Story = {
  args: machinesArgs({
    automatic: true,
    machines: [
      machine("studio", "Studio", { state: "connected", loginCount: 3, serviceAccountName: "Pokebots on Studio" }),
      machine("office-vps", "Office VPS", { state: "setting-up" }),
      machine("lab", "Lab server", {
        state: "failed",
        serviceAccountName: "Pokebots on Lab server",
        error: "Pokebots cannot reach the server. Make sure that it is online, then try again.",
      }),
      machine("home", "Home NAS", { state: "removed", serviceAccountName: "Pokebots on Home NAS" }),
      machine("new-vps", "New VPS", {}),
      machine("team-box", "Team box", { state: "member" }),
      machine("travel", "Travel laptop", { state: "offline" }),
      machine("old-mini", "Old mini", { state: "needs-update" }),
    ],
  }),
};

/** Three machines, as most users have them. */
export const MachinesThree: Story = {
  args: machinesArgs({
    automatic: true,
    machines: [
      machine("studio", "Studio", { state: "connected", loginCount: 3, serviceAccountName: "Pokebots on Studio" }),
      machine("office-vps", "Office VPS", {}),
      machine("team-box", "Team box", { state: "member" }),
    ],
  }),
};

/** No joined server yet, with the automatic setup off. */
export const MachinesNone: Story = { args: machinesArgs({ automatic: false, machines: [] }) };

const RESORSI = machine("resorsi", "Resorsi VPS", {
  state: "connected",
  loginCount: 12,
  serviceAccountName: "Pokebots on Resorsi VPS",
});
const SETTABLE: OnePasswordMachine[] = [RESORSI, machine("personal", "Personal VPS", {})];

const CANNOT: OnePasswordMachine[] = [
  machine("friends", "Friends server", { state: "member" }),
  machine("old-box", "Old box", { state: "needs-update" }),
];

/** The list is folded: one summary line, "Show machines", and "Set up all". */
const MIXED = machinesArgs({ automatic: true, machines: [...SETTABLE, ...CANNOT] });

export const MachinesSummaryCollapsed: Story = { args: MIXED };

/** "Show machines" opens the list, the automatic switch and the note about teammates. */
export const MachinesSummaryExpanded: Story = {
  args: MIXED,
  render: () => <SettledArgs>{() => <OnePasswordMachinesSection {...MIXED.machines} initiallyOpen />}</SettledArgs>,
};

/** Every server that can be set up is set up, so "Set up all" is gone. */
export const MachinesSummaryAllSetUp: Story = {
  args: machinesArgs({
    automatic: true,
    machines: [
      RESORSI,
      machine("personal", "Personal VPS", {
        state: "connected",
        loginCount: 4,
        serviceAccountName: "Pokebots on Personal VPS",
      }),
      ...CANNOT,
    ],
  }),
};

/** Every server is one that this computer cannot set up, so there is no "Set up all". */
export const MachinesSummaryNoneCanBeSetUp: Story = {
  args: machinesArgs({ automatic: true, machines: CANNOT }),
};

/** "Set up all" shows progress while a server is being set up. */
export const MachinesSummarySettingUp: Story = {
  args: machinesArgs(
    {
      automatic: true,
      machines: [RESORSI, machine("personal", "Personal VPS", { state: "setting-up" }), ...CANNOT],
    },
    true,
  ),
};
