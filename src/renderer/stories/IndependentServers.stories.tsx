import type { IndependentTransport } from "@pokebots/team-client/independent";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import IndependentChat from "../src/features/agent-threads/IndependentChat";

const directory = {
  machineId: "ovh-dokploy",
  agents: [
    { id: "coding", name: "Coding Bot" },
    { id: "poke", name: "Pokebot" },
  ],
  threads: [
    {
      id: "t1",
      owner: "ovh-dokploy",
      agentId: "coding",
      title: "Fix the login redirect",
      status: "busy" as const,
      epoch: 1,
    },
    {
      id: "t2",
      owner: "other",
      agentId: "poke",
      title: "Weekly server cleanup",
      status: "idle" as const,
      epoch: 1,
    },
  ],
  peers: [],
  canMigrate: false,
};

const transport: IndependentTransport = async ({ route }) => {
  if (route === "state") return JSON.stringify(directory);
  if (route === "history") return JSON.stringify({ entries: [] });
  return JSON.stringify({ ok: true });
};

const meta = {
  title: "Servers/Independent servers",
  component: IndependentChat,
  args: {
    initial: {},
    close: () => undefined,
    transport,
  },
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof IndependentChat>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Card: Story = {};
