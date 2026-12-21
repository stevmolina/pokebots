import type { AgentTask } from "@pokebots/contracts/ipc";
import { ComposerRunOn } from "@pokebots/ui/features/conversation/ComposerRunOn";
import { AgentThreadView } from "@pokebots/ui/features/conversation/threads/AgentThreadView";
import { createSignal } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { STORY_AGENT } from "../src/preview/fixtures";

const NOW = "2026-11-11T12:00:00.000Z";

const task: AgentTask = {
  id: "task-1",
  agentId: STORY_AGENT.id,
  threadId: "thread-1",
  origin: "user",
  title: "Run on",
  state: "idle",
  outcome: null,
  hold: null,
  activeTurnId: null,
  progress: null,
  error: null,
  queuedMessages: [],
  createdAt: NOW,
  updatedAt: NOW,
  closedAt: null,
};

/** The real message box with the Run on icon button in its action row, beside the mic and send. */
function RunOnStage(props: { current: string | null; v2?: boolean }) {
  return (
    <AgentThreadView
      task={task}
      limit={4}
      agent={STORY_AGENT}
      agents={[STORY_AGENT]}
      messages={[]}
      draft=""
      onDraftChange={() => undefined}
      onSend={async () => false}
      onStop={() => undefined}
      onRespondApproval={async () => false}
      onOpenLink={() => undefined}
      onPreview={() => undefined}
      onAttachmentAction={() => undefined}
      surface={{
        below: (
          <ComposerRunOn
            machines={
              props.v2
                ? [
                    { id: "home", name: "Home", kind: "home", online: true },
                    {
                      id: "mac",
                      name: "MacBook Pro",
                      kind: "computer",
                      online: true,
                      machineKind: "desktop",
                      readiness: { claude: true, codex: false, github: true },
                      load: {
                        cpuPercent: 82,
                        memoryAvailableBytes: 512 * 1024 * 1024,
                        diskFreeBytes: 12 * 1024 * 1024 * 1024,
                        runningThreads: 4,
                        maxThreads: 4,
                      },
                      busy: true,
                      suggestedMachineId: "ovh",
                    },
                    {
                      id: "ovh",
                      name: "OVH",
                      kind: "computer",
                      online: true,
                      machineKind: "server",
                      readiness: { claude: true, codex: true, github: true },
                      load: {
                        cpuPercent: 10,
                        memoryAvailableBytes: 9 * 1024 * 1024 * 1024,
                        diskFreeBytes: 40 * 1024 * 1024 * 1024,
                        runningThreads: 1,
                        maxThreads: 8,
                      },
                    },
                  ]
                : [
                    { id: "home", name: "Home", kind: "home", online: true },
                    { id: "mac", name: "MacBook Pro", kind: "computer", online: true },
                  ]
            }
            current={props.current}
            busy={false}
            fresh={!props.v2}
            onRefresh={() => undefined}
            onChange={() => undefined}
          />
        ),
      }}
    />
  );
}

const meta = {
  title: "Conversation/Composer run on",
  component: RunOnStage,
  parameters: { layout: "fullscreen" },
  render: (args) => (
    <div class="conversation" style={{ height: "100vh", display: "flex", "flex-direction": "column" }}>
      <RunOnStage {...args} />
    </div>
  ),
} satisfies Meta<typeof RunOnStage>;
export default meta;
type Story = StoryObj<typeof meta>;
export const HomeServer: Story = { args: { current: null } };
export const OwnComputer: Story = { args: { current: "mac" } };
/** Server and desktop runners with readiness and load, and a busy machine with a one-click move. */
export const RunnerLoad: Story = { args: { current: "ovh", v2: true } };
export const BusySuggestsMove: Story = { args: { current: "mac", v2: true } };

function MachinePicker(props: { edgeCases?: boolean; busy?: boolean }) {
  const [current, setCurrent] = createSignal<string | null>(null);
  const gb = 1024 ** 3;
  return (
    <div style={{ display: "grid", "place-items": "end start", height: "100vh", padding: "32px" }}>
      <ComposerRunOn
        machines={[
          {
            id: "home",
            name: "Home",
            kind: "home",
            online: true,
            readiness: { claude: true, codex: false, github: true },
            load: {
              cpuPercent: 35,
              memoryAvailableBytes: 5.6 * gb,
              diskFreeBytes: 47.5 * gb,
              runningThreads: 3,
              maxThreads: 4,
            },
          },
          {
            id: "mac",
            name: props.edgeCases ? "MacBook-Pro-with-a-very-long-computer-name" : "MacBook Pro de Usuario",
            kind: "computer",
            online: true,
            readiness: { claude: !props.edgeCases, codex: true, github: !props.edgeCases },
            load: {
              cpuPercent: props.edgeCases ? null : 47,
              memoryAvailableBytes: 2.8 * gb,
              diskFreeBytes: 92.7 * gb,
              runningThreads: 0,
              maxThreads: 4,
            },
          },
          ...(props.edgeCases ? [{ id: "offline", name: "Laptop", kind: "computer" as const, online: false }] : []),
        ]}
        current={current()}
        busy={props.busy ?? false}
        onRefresh={() => undefined}
        onChange={setCurrent}
      />
    </div>
  );
}

export const CompareMachines: Story = { args: { current: null }, render: () => <MachinePicker /> };
export const PartialReports: Story = { args: { current: null }, render: () => <MachinePicker edgeCases /> };
export const ActiveTurn: Story = { args: { current: null }, render: () => <MachinePicker busy /> };
