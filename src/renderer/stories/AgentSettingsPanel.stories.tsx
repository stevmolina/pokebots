import {
  type AgentFolderList,
  type BrowserProfileSummary,
  nextBrowserProfileHue,
  type RoutineSchedule,
} from "@pokebots/contracts/ipc";
import { Button } from "@pokebots/ui";
import { ProviderModelPicker } from "@pokebots/ui/components/ProviderModelPicker";
import type { AgentFolderCalls } from "@pokebots/ui/features/conversation/AgentFolders";
import AgentSettingsPanel from "@pokebots/ui/features/conversation/AgentSettingsPanel";
import { AgentSessions, AgentSessionsToolbar } from "@pokebots/ui/features/conversation/threads/AgentSessions";
import { MAIN_THREAD_ID, type ThreadItem } from "@pokebots/ui/features/conversation/threads/thread-types";
import { createStore } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { AgentRoutinesOverview } from "../src/features/conversation/AgentRoutinesOverview";
import type { RoutineEditorRecord } from "../src/features/conversation/routines-port";
import { STORY_AGENT, STORY_AGENT_STATUS, STORY_MODELS, storyRuntimeSettings } from "./fixtures";

const meta = {
  title: "Settings/Shared Agent Form",
  component: AgentSettingsPanel,
  args: {
    agent: STORY_AGENT,
    runtimeSettings: storyRuntimeSettings(STORY_AGENT),
    agentStatus: STORY_AGENT_STATUS,
    modelOptions: STORY_MODELS,
    working: false,
    autoApprove: true,
    onUpdatePermissions: fn(async () => undefined),
    busyMessageModeEditable: true,
    newChatEditable: true,
    quickAcknowledgementEditable: true,
    browserProfiles: {
      profiles: [
        { id: "0a1b2c3d4e5f60718293a4b5c6d7e8f9", name: "Client A", hue: 215 },
        { id: "f9e8d7c6b5a4938271605f4e3d2c1b0a", name: "Client B", hue: 30 },
      ],
      onChange: fn(async () => undefined),
      onCreate: fn(async () => "1b2c3d4e5f60718293a4b5c6d7e8f90a"),
      onManage: fn(),
    },
    defaultBusyMessageMode: "queue",
    width: 296,
    maxWidth: () => 640,
    onClose: fn(),
    onStartNewChat: fn(async () => {}),
    onDeleteHistory: fn(async () => {}),
    onResize: fn(),
    onResizeEnd: fn(),
    onUpdateAgent: fn(async () => undefined),
    onUpdateRuntimeSettings: fn(async () => true),
    onSetAgentAvatar: fn(async () => undefined),
  },
  render: (args) => (
    <main class="agent-memories-story-stage">
      <AgentSettingsPanel {...args} />
    </main>
  ),
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta<typeof AgentSettingsPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

const STORY_NOW = Date.now();
const ago = (minutes: number) => new Date(STORY_NOW - minutes * 60_000).toISOString();
const session = (id: string, title: string, minutesAgo: number, kind: ThreadItem["kind"] = "side"): ThreadItem => ({
  id,
  kind,
  title,
  updatedAt: ago(minutesAgo),
  status: { kind: "idle" },
});

/** Mix requests, active work, unread results and older chats. */
const ACTIVITY_SESSIONS: ThreadItem[] = [
  {
    ...session("s1", "Simplify the right sidebar", 1),
    status: { kind: "working" },
    phase: "working",
    activity: "editing",
  },
  {
    ...session(MAIN_THREAD_ID, "Publish the desktop update", 25, "main"),
    status: { kind: "waiting", reason: "approval" },
    phase: "waiting",
  },
  { ...session("s3", "Find similar issues", 8), status: { kind: "working" }, phase: "working", activity: "searching" },
  {
    ...session("s4", "Review the server logs", 12),
    status: { kind: "working" },
    phase: "working",
    activity: "reading",
  },
  { ...session("s5", "Draft release notes", 3), phase: "done", unread: 1 },
  session("s6", "Sidebar compact toggle", 60 * 24 * 20),
];

const ACTIVITY_ARCHIVED: ThreadItem[] = [
  session("a1", "Old onboarding copy", 60 * 24 * 30),
  session("a2", "Launch checklist", 60 * 24 * 40),
];

const routine = (id: string, name: string, active: boolean, schedule: RoutineSchedule): RoutineEditorRecord => ({
  id,
  name,
  instruction: name,
  active,
  timezone: "UTC",
  trigger: {
    id: `${id}-trigger`,
    routineId: id,
    schedule,
    nextRunAt: ago(-60),
    createdAt: ago(60 * 24 * 7),
    updatedAt: ago(60 * 24 * 7),
  },
  createdAt: ago(60 * 24 * 7),
  updatedAt: ago(60 * 24 * 7),
});

const ROUTINES: RoutineEditorRecord[] = [
  routine("r1", "Review project priorities", true, { kind: "weekdays", time: "09:00" }),
  routine("r2", "Weekly summary", false, { kind: "weekly", weekday: 5, time: "17:00" }),
];

const ROUTINES_TAB = <AgentRoutinesOverview routines={ROUTINES} onOpen={fn()} />;

/** The Chats tab: one flat list of Working, Done, Recent and Settled. The Routines tab has its own list. */
export const MinimalistActivity: Story = {
  args: {
    width: 340,
    libraryOverview: <div style={{ padding: "8px 0", color: "var(--pokebots-text-secondary)" }}>Library content</div>,
    heroMeta: (
      <>
        <ProviderModelPicker
          provider={storyRuntimeSettings(STORY_AGENT).provider}
          value={STORY_AGENT.model}
          reasoningEffort={STORY_AGENT.reasoningEffort}
          modelOptions={STORY_MODELS}
          agentStatus={STORY_AGENT_STATUS}
          variant="pill"
          onChange={fn()}
        />
        <span class="agent-settings-hero-meta-sep" aria-hidden="true">
          ·
        </span>
        <Button
          variant="ghost"
          size="sm"
          type="button"
          class="agent-settings-hero-computer"
          aria-label="Computer: Asleep"
          onClick={fn()}
        >
          <span class="agent-settings-computer-dot" aria-hidden="true" />
          <span>Asleep</span>
        </Button>
      </>
    ),
    chatActions: <AgentSessionsToolbar canStartNew onNew={fn()} searchOpen={false} onSearch={fn()} />,
    overview: (
      <AgentSessions
        layout="embedded"
        sessions={ACTIVITY_SESSIONS}
        archived={ACTIVITY_ARCHIVED}
        activeId="s1"
        canStartNew
        onOpen={fn()}
        onNew={fn()}
        onArchive={fn()}
        onRestore={fn()}
        onRename={fn()}
        onDelete={fn()}
      />
    ),
    routinesOverview: ROUTINES_TAB,
  },
};
export const Working: Story = { args: { working: true } };
/** A Codex model with a fast tier: the Model picker menu shows Effort and the Fast switch, as in the chat header. */
export const FastMode: Story = {
  args: {
    agent: { ...STORY_AGENT, provider: "codex", model: "gpt-6-luna", reasoningEffort: "high", fastMode: true },
    runtimeSettings: { provider: "codex", model: "gpt-6-luna", reasoningEffort: "high" },
    fastMode: true,
    onFastModeChange: fn(),
  },
};
/** The user's own level of the agent. The row opens the notification settings, the one place that changes it. */
export const NotificationLevel: Story = {
  args: { backupModelsEditable: true, notificationLevel: { current: null, serverLevel: "needs-me", onOpen: fn() } },
};
export const WorkspaceOnly: Story = { args: { agent: { ...STORY_AGENT, access: "workspace" } } };

const STORY_FOLDERS: AgentFolderList = {
  workspace: "/Users/sam/OpenBot/Agents/Chief",
  shared: "/Users/sam/OpenBot/Shared",
  folders: [
    { path: "/Users/sam/Projects/Leads", found: true },
    { path: "/Users/sam/Documents/Contracts 2026", found: false },
  ],
  excluded: ["/Users/sam/Projects/Leads/Clients/Private", "/Users/sam/OpenBot/Agents/Chief/archive"],
};

function storyFolderCalls(): AgentFolderCalls {
  const change = async () => ({ outcome: "cancelled", list: STORY_FOLDERS }) as const;
  return {
    list: async () => STORY_FOLDERS,
    choose: change,
    add: change,
    remove: change,
    drop: change,
    exclude: change,
    addExclusion: change,
    include: change,
  };
}

/**
 * Two added folders; one was moved, so the row and the Folders page say that it is not found. Two
 * folders in them are excluded.
 */
export const WorkspaceOnlyFolders: Story = {
  args: {
    agent: {
      ...STORY_AGENT,
      access: "workspace",
      additionalFolders: STORY_FOLDERS.folders.map((folder) => folder.path),
    },
    folders: storyFolderCalls(),
  },
};
/** Full reach, but the agent asks before it acts. */
export const AskFirst: Story = { args: { agent: { ...STORY_AGENT, access: "full" }, autoApprove: false } };
/** The agent steers messages sent while it works, whatever the app default says. */
export const SteersWhileWorking: Story = { args: { agent: { ...STORY_AGENT, busyMessageMode: "steer" } } };
/** Steer, from the app default, on a provider that cannot steer: the note says the messages queue. */
export const SteerUnsupportedProvider: Story = {
  args: {
    defaultBusyMessageMode: "steer",
    runtimeSettings: { provider: "cursor", model: STORY_AGENT.model, reasoningEffort: STORY_AGENT.reasoningEffort },
  },
};
/** An agent on a remote host: the setting belongs to that host, so the row is hidden. */
export const RemoteAgent: Story = {
  args: {
    onUpdatePermissions: undefined,
    busyMessageModeEditable: false,
    newChatEditable: false,
    quickAcknowledgementEditable: false,
    browserProfiles: undefined,
  },
};
/**
 * Advanced, then Browser profile, then New profile: the name field opens in the list. Add makes the
 * profile and gives it to the agent. "Client A" is taken.
 */
export const NewBrowserProfile: Story = {
  render: (args) => {
    const [profiles, setProfiles] = createStore<{ list: Pick<BrowserProfileSummary, "id" | "name" | "hue">[] }>({
      list: [
        { id: "0a1b2c3d4e5f60718293a4b5c6d7e8f9", name: "Client A", hue: 215 },
        { id: "f9e8d7c6b5a4938271605f4e3d2c1b0a", name: "Client B", hue: 30 },
      ],
    });
    return (
      <main class="agent-memories-story-stage">
        <AgentSettingsPanel
          {...args}
          browserProfiles={{
            profiles: profiles.list,
            onChange: fn(async () => undefined),
            onCreate: async (name) => {
              if (profiles.list.some((profile) => profile.name.toLowerCase() === name.toLowerCase()))
                throw new Error("A profile with this name already exists.");
              const id = crypto.randomUUID().replaceAll("-", "");
              setProfiles((draft) => {
                draft.list.push({ id, name, hue: nextBrowserProfileHue(draft.list.map((profile) => profile.hue)) });
              });
              return id;
            },
            onManage: fn(),
          }}
        />
      </main>
    );
  },
};
export const SaveFailure: Story = {
  args: {
    onUpdateAgent: fn(async () => {
      throw new Error("Could not save agent settings. Try again.");
    }),
  },
};
