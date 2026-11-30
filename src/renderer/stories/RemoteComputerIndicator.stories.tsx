import type { RemoteComputerSession } from "@pokebots/contracts/ipc";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { PrototypeApp } from "./prototype-support";

/** The real app while agents on joined servers act on this computer. */
function IndicatorApp(props: { sessions: RemoteComputerSession[] }) {
  return (
    <PrototypeApp
      setup={(mock) => {
        mock.api.computerUse.getRemoteSessions = async () => props.sessions;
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

const meta = {
  title: "Computer Use/Remote computer indicator",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const TwoServersActive: Story = {
  render: () => <IndicatorApp sessions={[resorsi, personal]} />,
};

export const OneServerActive: Story = {
  render: () => <IndicatorApp sessions={[resorsi]} />,
};

/** A session that went quiet between steps shows nothing. */
export const SessionQuiet: Story = {
  render: () => <IndicatorApp sessions={[{ ...resorsi, busy: false }]} />,
};
