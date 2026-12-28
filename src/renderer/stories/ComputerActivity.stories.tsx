import type { RemoteComputerSession, SessionRunnerSession } from "@pokebots/contracts/ipc";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { ComputerActivityRows } from "../src/features/computer-use/ComputerActivity";
import { buildComputerActivityEntries, type ComputerActivity } from "../src/features/computer-use/computer-activity";
import "../src/features/computer-use/computer-use.css";

function mockActivity(
  remote: readonly RemoteComputerSession[],
  chats: readonly SessionRunnerSession[],
): ComputerActivity {
  const entries = buildComputerActivityEntries(remote, chats);
  const describe = (entry: (typeof entries)[number]) =>
    entry.kinds.length > 1 ? "Screen & chat" : entry.kinds[0] === "chat" ? "Chat" : "Screen";
  const tooltip = (entry: (typeof entries)[number]) => {
    const actors = entry.agentNames.length > 0 ? entry.agentNames.join(", ") : entry.serverName;
    const who = entry.usesServerFallback ? entry.serverName : `${actors} on ${entry.serverName}`;
    return `${who} · ${describe(entry)}`;
  };
  return {
    entries: () => entries,
    describe,
    tooltip,
    stop: async () => undefined,
    isStopping: () => false,
  };
}

function SidebarFooterFrame(props: { label: string; activity: ComputerActivity }) {
  return (
    <div style={{ display: "grid", gap: "6px", width: "260px" }}>
      <div style={{ "font-size": "11px", color: "var(--pokebots-text-muted)", "padding-inline": "8px" }}>
        {props.label}
      </div>
      <div
        style={{
          background: "var(--pokebots-bg-sidebar, var(--pokebots-surface-secondary))",
          border: "1px solid var(--pokebots-border-subtle)",
          "border-radius": "12px",
          padding: "6px 0",
        }}
      >
        <ComputerActivityRows activity={props.activity} />
      </div>
    </div>
  );
}

const meta: Meta = {
  title: "Sidebar/ComputerActivity",
  parameters: { layout: "centered" },
};

export default meta;
type Story = StoryObj;

export const AllStates: Story = {
  render: () => (
    <div style={{ display: "grid", gap: "16px", padding: "16px" }}>
      <SidebarFooterFrame
        label="Same bot using screen & chat (merged into 1 line)"
        activity={mockActivity(
          [{ serverId: "vps-1", serverName: "Personal VPS", agentNames: ["Builder"], startedAt: 1000, busy: true }],
          [
            {
              serverId: "vps-1",
              serverName: "Personal VPS",
              sessionKey: "s1",
              agentName: "Builder",
              title: "Fix layout",
              provider: "claude",
              workFolder: "/tmp/app",
              startedAt: 1000,
              busy: true,
            },
          ],
        )}
      />
      <SidebarFooterFrame
        label="Two different bots (screen + chat)"
        activity={mockActivity(
          [{ serverId: "vps-1", serverName: "Personal VPS", agentNames: ["Builder"], startedAt: 1000, busy: true }],
          [
            {
              serverId: "vps-1",
              serverName: "Personal VPS",
              sessionKey: "s2",
              agentName: "Scout",
              title: "Check PR",
              provider: "claude",
              workFolder: "/tmp/app",
              startedAt: 2000,
              busy: false,
            },
          ],
        )}
      />
      <SidebarFooterFrame
        label="Multiple bots sharing chat (+1)"
        activity={mockActivity(
          [],
          [
            {
              serverId: "vps-1",
              serverName: "Personal VPS",
              sessionKey: "s1",
              agentName: "Builder",
              title: "Build",
              provider: "claude",
              workFolder: "/tmp/app",
              startedAt: 2000,
              busy: true,
            },
            {
              serverId: "vps-1",
              serverName: "Personal VPS",
              sessionKey: "s2",
              agentName: "Scout",
              title: "Review",
              provider: "claude",
              workFolder: "/tmp/app",
              startedAt: 1000,
              busy: false,
            },
          ],
        )}
      />
      <SidebarFooterFrame
        label="Older host fallback (no bot name)"
        activity={mockActivity([{ serverId: "vps-2", serverName: "Personal VPS", startedAt: 1000, busy: false }], [])}
      />
    </div>
  ),
};
