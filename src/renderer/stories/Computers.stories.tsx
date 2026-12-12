import type { MarketplaceBuiltIn } from "@pokebots/ui/features/marketplace/marketplace-built-ins";
import type { CloudComputer } from "@pokebots/ui/features/servers/CloudComputerList";
import { AgentComputerPanel } from "@pokebots/ui/features/settings/AgentComputerPanel";
import { createStore } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { StandaloneToolPage } from "../src/features/window/StandaloneToolPage";

function ComputersStory(props: {
  management: boolean;
  connected?: boolean;
  account?: boolean;
  empty?: boolean;
  /** The built-in Agent Computer state that the host reports. */
  builtIn?: MarketplaceBuiltIn;
}) {
  const [state, setState] = createStore<{ machines: CloudComputer[]; connected: boolean }>({
    connected: props.connected !== false,
    machines: [
      {
        id: "work",
        context: "research",
        status: "running",
        size: "standard",
        deadlineAt: "2030-01-01T14:30:00Z",
        liveViewUrl: "https://computer.mcpbox.dev",
      },
      { id: "render", context: "video", status: "paused", size: "large", deadlineAt: null, liveViewUrl: null },
    ],
  });
  return (
    <AgentComputerPanel
      standalone
      builtIn={props.builtIn}
      status={{ connected: state.connected, keyHint: "cmk_preview", error: null }}
      accountMachines={props.account === true}
      allowance={
        props.account ? { seconds_remaining: 600, minutes_remaining: 10, resets_at: "2030-01-01T14:30:00Z" } : null
      }
      statusError={null}
      machines={state.connected || props.account ? (props.empty ? [] : state.machines) : null}
      machinesError={null}
      busy={null}
      onConnect={() =>
        setState((state) => {
          state.connected = true;
        })
      }
      onDisconnect={() =>
        setState((state) => {
          state.connected = false;
        })
      }
      onTest={() => {}}
      onRefresh={() => {}}
      onOpenLiveView={() => {}}
      onGetKey={() => {}}
      onManage={
        props.management && state.connected
          ? async (input) =>
              setState((state) => {
                const row = state.machines.find((machine) =>
                  input.operation === "start" ? machine.context === input.target : machine.id === input.target,
                );
                if (input.operation === "start") {
                  if (row) row.status = "running";
                  else
                    state.machines.push({
                      id: input.target,
                      context: input.target,
                      size: input.size,
                      status: "running",
                      deadlineAt: null,
                      liveViewUrl: null,
                    });
                }
                if (row && input.operation === "stop") {
                  row.status = "paused";
                  row.liveViewUrl = null;
                }
                if (row && input.operation === "destroy")
                  state.machines = state.machines.filter((machine) => machine.id !== row.id);
              })
          : undefined
      }
    />
  );
}
const meta = {
  decorators: [
    (Story) => (
      <StandaloneToolPage onClose={() => {}}>
        <Story />
      </StandaloneToolPage>
    ),
  ],

  title: "Servers/Computers",
  component: ComputersStory,
  args: { management: true },
  parameters: {
    layout: "fullscreen",
    viewport: {
      options: {
        computersPhone: { name: "Phone — 390 × 844", styles: { width: "390px", height: "844px" } },
      },
    },
  },
} satisfies Meta<typeof ComputersStory>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Before: Story = { args: { management: false } };
export const Desktop: Story = {};
export const Phone: Story = { globals: { viewport: { value: "computersPhone", isRotated: false } } };
export const Disconnected: Story = { args: { connected: false } };
/** The state line of the built-in Agent Computer at the top, as the Apps tab shows it. */
export const BuiltInConnected: Story = { args: { builtIn: { id: "computer", state: "connected" } } };
export const BuiltInError: Story = {
  args: { builtIn: { id: "computer", state: "error", reason: "token", failedAt: Date.UTC(2026, 11, 7, 18, 42) } },
};

export const PokebotsAccount: Story = { args: { connected: false, account: true, management: false } };
export const PokebotsAccountEmpty: Story = {
  args: { connected: false, account: true, management: false, empty: true },
};
