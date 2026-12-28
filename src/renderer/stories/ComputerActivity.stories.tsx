import type { RemoteComputerSession, SessionRunnerSession } from "@pokebots/contracts/ipc";
import { createSignal } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { ComputerActivityRows } from "../src/features/computer-use/ComputerActivity";
import {
  buildComputerActivityAvatarLookup,
  buildComputerActivityEntries,
  type ComputerActivity,
  type ComputerActivityEntry,
  type ComputerActivityKind,
  resolveComputerActivityAvatar,
} from "../src/features/computer-use/computer-activity";
import "../src/features/computer-use/computer-use.css";

const sampleAvatarLookup = buildComputerActivityAvatarLookup([
  {
    serverId: "vps-1",
    agents: [
      { name: "Builder", avatarSeed: "builder-bot", avatarHue: 150 },
      { name: "Scout", avatarSeed: "scout-bot", avatarHue: 215 },
    ],
  },
]);

function resolveSampleAvatar(entry: ComputerActivityEntry) {
  return resolveComputerActivityAvatar(entry, sampleAvatarLookup);
}

function createInteractiveActivity(
  initialRemote: readonly RemoteComputerSession[],
  initialChats: readonly SessionRunnerSession[],
): ComputerActivity {
  const [remote, setRemote] = createSignal<readonly RemoteComputerSession[]>(initialRemote);
  const [chats, setChats] = createSignal<readonly SessionRunnerSession[]>(initialChats);
  const entries = () => buildComputerActivityEntries(remote(), chats());
  const describe = (entry: ComputerActivityEntry) =>
    entry.kinds.length > 1 ? "Screen & chat" : entry.kinds[0] === "chat" ? "Chat" : "Screen";
  const tooltip = (entry: ComputerActivityEntry) => {
    const actors = entry.agentNames.length > 0 ? entry.agentNames.join(", ") : entry.serverName;
    const who = entry.usesServerFallback ? entry.serverName : `${actors} on ${entry.serverName}`;
    return `${who} · ${describe(entry)}`;
  };
  const stop = async (entry: ComputerActivityEntry, kind?: ComputerActivityKind) => {
    const targets = kind ? [kind] : entry.kinds;
    for (const target of targets) {
      if (target === "control") setRemote((list) => list.filter((item) => item.serverId !== entry.serverId));
      else setChats((list) => list.filter((item) => item.serverId !== entry.serverId));
    }
  };
  const stopAll = async () => {
    setRemote([]);
    setChats([]);
  };
  return {
    entries,
    describe,
    tooltip,
    stop,
    stopAll,
    isStopping: () => false,
    isStoppingAll: () => false,
  };
}

function SidebarFooterFrame(props: {
  label: string;
  activity: ComputerActivity;
  defaultOpen?: boolean;
  isMac?: boolean;
}) {
  return (
    <div style={{ display: "grid", gap: "6px", width: "300px" }}>
      <div style={{ "font-size": "11px", color: "var(--pokebots-text-muted)", "padding-inline": "12px" }}>
        {props.label}
      </div>
      <div
        style={{
          background: "var(--pokebots-bg-sidebar, var(--pokebots-surface-secondary))",
          border: "1px solid var(--pokebots-border)",
          "border-radius": "14px",
          padding: "8px 0",
        }}
      >
        <ComputerActivityRows
          activity={props.activity}
          isMac={props.isMac ?? true}
          resolveAvatar={resolveSampleAvatar}
          defaultOpen={props.defaultOpen}
        />
      </div>
    </div>
  );
}

const THREE_SESSION_REMOTE: readonly RemoteComputerSession[] = [
  { serverId: "vps-1", serverName: "Personal VPS", agentNames: ["Builder"], startedAt: 1000, busy: true },
  { serverId: "vps-2", serverName: "Work VPS", startedAt: 1500, busy: true },
];

const THREE_SESSION_CHATS: readonly SessionRunnerSession[] = [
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
];

const meta: Meta = {
  title: "Sidebar/ComputerActivity",
  parameters: { layout: "centered" },
};

export default meta;
type Story = StoryObj;

export const CollapsedDock: Story = {
  render: () => {
    const activity = createInteractiveActivity(THREE_SESSION_REMOTE, THREE_SESSION_CHATS);
    return (
      <div style={{ padding: "240px 24px 24px" }}>
        <SidebarFooterFrame label="Three active sessions (collapsed dock, click to open)" activity={activity} />
      </div>
    );
  },
};

export const ExpandedPopover: Story = {
  render: () => {
    const activity = createInteractiveActivity(THREE_SESSION_REMOTE, THREE_SESSION_CHATS);
    return (
      <div style={{ padding: "240px 24px 24px" }}>
        <SidebarFooterFrame label="Three active sessions (expanded popover)" activity={activity} defaultOpen />
      </div>
    );
  },
};

export const AllStates: Story = {
  render: () => {
    const merged = createInteractiveActivity(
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
    );
    const threeSessions = createInteractiveActivity(THREE_SESSION_REMOTE, THREE_SESSION_CHATS);
    const sharedChat = createInteractiveActivity(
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
    );
    const olderHost = createInteractiveActivity(
      [{ serverId: "vps-2", serverName: "Work VPS", startedAt: 1000, busy: false }],
      [],
    );
    return (
      <div style={{ display: "grid", gap: "16px", padding: "16px" }}>
        <SidebarFooterFrame label="Same bot using screen & chat (merged into 1 row in popover)" activity={merged} />
        <SidebarFooterFrame label="Three active sessions (two screen + one chat)" activity={threeSessions} />
        <SidebarFooterFrame label="Multiple bots sharing chat (+1)" activity={sharedChat} />
        <SidebarFooterFrame
          label="Older host fallback (no bot name, non-Mac label)"
          isMac={false}
          activity={olderHost}
        />
      </div>
    );
  },
};
