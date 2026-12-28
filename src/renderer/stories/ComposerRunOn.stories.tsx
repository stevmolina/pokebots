import { type AgentTask, AUTO_MACHINE_ID } from "@pokebots/contracts/ipc";
import { SESSION_RUNNER_NO_THREAD_LIMIT } from "@pokebots/contracts/team-protocol/session-runner-v2";
import type { AgentMessage } from "@pokebots/ui/data";
import {
  ComposerRunOn,
  type ComposerRunOnProps,
  type RunOnMachine,
} from "@pokebots/ui/features/conversation/ComposerRunOn";
import { AgentThreadView } from "@pokebots/ui/features/conversation/threads/AgentThreadView";
import { createSignal, createStore } from "solid-js";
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
function RunOnStage(props: { current: string | null; v2?: boolean; auto?: "runner" | "home" }) {
  const [chat, setChat] = createStore<{
    current: string | null;
    draft: string;
    messages: AgentMessage[];
    pinned: boolean;
  }>({
    current: props.current,
    draft: props.auto ? "Check the latest build." : "",
    messages: [],
    pinned: false,
  });
  const fresh = () => (props.auto ? chat.messages.length === 0 : !props.v2);
  const auto = (): ComposerRunOnProps["auto"] => {
    if (!props.auto) return undefined;
    if (chat.pinned) return { mode: "pinned" };
    if (!fresh()) return undefined;
    return {
      mode: "draft",
      selected: chat.current === AUTO_MACHINE_ID,
      onChoose: () =>
        setChat((draft) => {
          draft.current = AUTO_MACHINE_ID;
        }),
    };
  };
  const machines = (): RunOnMachine[] => {
    const home: RunOnMachine = { id: "home", name: props.auto ? "Personal VPS" : "Home", kind: "home", online: true };
    if (props.auto === "home") return [home];
    const mac: RunOnMachine = { id: "mac", name: "MacBook Pro", kind: "computer", online: true };
    if (!props.v2) return [home, mac];
    const serverId = props.auto ? "build" : "ovh";
    return [
      home,
      {
        ...mac,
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
        suggestedMachineId: serverId,
      },
      {
        id: serverId,
        name: props.auto ? "Build server" : "OVH",
        kind: "computer",
        online: true,
        machineKind: "server",
        readiness: { claude: true, codex: true, github: true },
        load: {
          cpuPercent: 10,
          memoryAvailableBytes: 9 * 1024 * 1024 * 1024,
          diskFreeBytes: 40 * 1024 * 1024 * 1024,
          runningThreads: 1,
          maxThreads: SESSION_RUNNER_NO_THREAD_LIMIT,
        },
      },
    ];
  };
  return (
    <AgentThreadView
      task={props.auto && fresh() ? null : task}
      limit={4}
      agent={STORY_AGENT}
      agents={[STORY_AGENT]}
      messages={chat.messages}
      draft={chat.draft}
      onDraftChange={(value) =>
        setChat((draft) => {
          draft.draft = value;
        })
      }
      onSend={async (message) => {
        const mode = props.auto;
        if (!mode || !fresh()) return false;
        setChat((draft) => {
          draft.pinned = draft.current === AUTO_MACHINE_ID;
          // The fixture gives the saved choice from the host.
          if (draft.pinned) draft.current = mode === "home" ? null : "build";
          draft.messages = [{ id: "first-message", author: "you", body: message, time: "12:00" }];
          draft.draft = "";
        });
        return true;
      }}
      onStop={() => undefined}
      onRespondApproval={async () => false}
      onOpenLink={() => undefined}
      onPreview={() => undefined}
      onAttachmentAction={() => undefined}
      surface={{
        below: (
          <ComposerRunOn
            machines={machines()}
            current={props.auto ? (chat.current === AUTO_MACHINE_ID ? null : chat.current) : props.current}
            auto={auto()}
            busy={false}
            fresh={fresh()}
            onRefresh={() => undefined}
            onChange={(value) =>
              setChat((draft) => {
                draft.current = value;
                draft.pinned = false;
              })
            }
          />
        ),
      }}
    />
  );
}

const meta = {
  title: "Conversation/Composer run on",
  component: RunOnStage,
  parameters: {
    layout: "fullscreen",
    viewport: {
      options: { chatWindow: { name: "Chat window", styles: { width: "390px", height: "720px" } } },
    },
  },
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
/** First send chooses a machine once. Open the picker again to see it pinned, or choose another machine. */
export const AutoPlacement: Story = { args: { auto: "runner", current: AUTO_MACHINE_ID, v2: true } };
export const AutoPlacementHome: Story = { args: { auto: "home", current: AUTO_MACHINE_ID } };
export const AutoPlacementNarrow: Story = {
  ...AutoPlacement,
  globals: { viewport: { value: "chatWindow", isRotated: false } },
};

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
              maxThreads: SESSION_RUNNER_NO_THREAD_LIMIT,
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
