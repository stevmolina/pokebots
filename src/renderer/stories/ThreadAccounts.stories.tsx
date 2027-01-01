import type { AgentTask } from "@pokebots/contracts/ipc";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { requireFixture, STORY_AGENT_STATUS, STORY_AGENT_SUMMARIES } from "../src/preview/fixtures";
import type { MockPokebotsControls, MockPokebotsOptions } from "../src/preview/mock-pokebots";
import { PrototypeApp } from "./prototype-support";

/** The model menu of two side threads of one agent, each on its own Claude account. */

const WORK = "a00000000000000a1";
const USA = "a00000000000000b2";
const RUNTIME = { provider: "claude", model: "claude-opus-5-5", reasoningEffort: "high" } as const;

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const account = (id: string, label: string, email: string) => ({
  id,
  label,
  email,
  state: "connected" as const,
  message: null,
});

function thread(id: string, title: string, minutes: number, fields: Partial<AgentTask> = {}): AgentTask {
  return {
    id,
    agentId: "chief",
    threadId: `thread-${id}`,
    origin: "user",
    title,
    state: "idle",
    outcome: "completed",
    hold: null,
    activeTurnId: null,
    progress: null,
    error: null,
    queuedMessages: [],
    createdAt: minutesAgo(minutes),
    updatedAt: minutesAgo(minutes),
    closedAt: null,
    ...fields,
  };
}

const window = (usedPercent: number, windowDurationMins: number) => ({
  usedPercent,
  windowDurationMins,
  resetsAt: Math.floor(Date.now() / 1000) + 7_200,
});

const OPTIONS: MockPokebotsOptions = {
  agents: [
    {
      ...requireFixture(STORY_AGENT_SUMMARIES[0], "Story agent"),
      id: "chief",
      name: "Chief",
      threadId: "thread-chief",
      provider: "claude",
      model: "claude-opus-5-5",
      reasoningEffort: "high",
    },
  ],
  agentStatus: {
    ...STORY_AGENT_STATUS,
    providers: (STORY_AGENT_STATUS.providers ?? []).map((row) =>
      row.id === "claude"
        ? {
            ...row,
            accounts: [
              account("default", "Claude Main", "main@example.com"),
              account(WORK, "Claude Work", "work@example.com"),
              account(USA, "Claude USA", "usa@example.com"),
            ],
          }
        : row,
    ),
  },
  usage: {
    limits: [
      { id: "claude", primary: window(91, 300), secondary: window(64, 10_080) },
      { id: "claude", accountId: WORK, primary: window(28, 300), secondary: window(41, 10_080) },
      { id: "claude", accountId: USA, primary: window(6, 300), secondary: window(12, 10_080) },
    ],
  },
  tasks: {
    chief: [
      thread("work", "Work release notes", 2, { runtime: { ...RUNTIME, providerAccountId: WORK } }),
      thread("usa", "USA tax checklist", 4, { runtime: { ...RUNTIME, providerAccountId: USA } }),
      thread("plain", "Follows the agent", 9),
    ],
  },
};

/** The backend sends each reading of the plan limits as an event too. The mock only answers with it. */
function sendUsageEvents(mock: MockPokebotsControls): void {
  const read = mock.api.agent.getUsage;
  mock.api.agent.getUsage = async (agentId) => {
    const usage = await read(agentId);
    mock.emitAgentEvent({ type: "usage-changed", usage });
    return usage;
  };
}

const meta = {
  title: "Conversation/Thread accounts",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const TwoThreadsTwoAccounts: Story = {
  render: () => (
    <div style={{ height: "100vh" }}>
      <PrototypeApp options={OPTIONS} setup={sendUsageEvents} />
    </div>
  ),
};
