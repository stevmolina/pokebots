import type { RemoteComputerSession, SessionRunnerSession } from "@pokebots/contracts/ipc";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { PrototypeApp } from "./prototype-support";

/** The real app while agents on joined servers act on this computer. */
function ActivityApp(props: { sessions: RemoteComputerSession[]; chats?: SessionRunnerSession[] }) {
  return (
    <PrototypeApp
      setup={(mock) => {
        mock.api.computerUse.getRemoteSessions = async () => props.sessions;
        mock.api.computerUse.getSessionRunnerSessions = async () => props.chats ?? [];
        mock.api.computerUse.stopRemoteSession = async () => undefined;
      }}
    />
  );
}

const now = Date.now();
const resorsi: RemoteComputerSession = {
  serverId: "server-resorsi",
  serverName: "Resorsi VPS",
  startedAt: now,
  busy: true,
};
const personal: RemoteComputerSession = {
  serverId: "server-personal",
  serverName: "Personal VPS",
  startedAt: now,
  busy: true,
};

const chat: SessionRunnerSession = {
  serverId: "server-personal",
  serverName: "Personal VPS",
  sessionKey: "session-1",
  agentName: "Research",
  title: "Check the sources",
  provider: "codex",
  workFolder: "/tmp/research",
  startedAt: now,
  busy: true,
};

const meta = {
  title: "Computer Use/Computer activity",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const TwoServersActive: Story = {
  render: () => <ActivityApp sessions={[resorsi, personal]} />,
};

export const OneServerActive: Story = {
  render: () => <ActivityApp sessions={[resorsi]} />,
};

/** One server uses the screen, and a bot of another runs a chat here. */
export const ControlAndChat: Story = {
  render: () => <ActivityApp sessions={[resorsi]} chats={[chat]} />,
};

/** Between two steps the row stays, with a quiet icon. */
export const BetweenSteps: Story = {
  render: () => <ActivityApp sessions={[{ ...resorsi, busy: false }]} />,
};

/** A long server name is cut, and Stop keeps its place. */
export const LongServerName: Story = {
  render: () => <ActivityApp sessions={[{ ...resorsi, serverName: "Operations and reporting server in Frankfurt" }]} />,
};
