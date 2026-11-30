import { type AgentFolderList, type BrowserProfileSummary, nextBrowserProfileHue } from "@pokebots/contracts/ipc";
import { Button, ChevronRight } from "@pokebots/ui";
import { ProviderModelPicker } from "@pokebots/ui/components/ProviderModelPicker";
import type { AgentFolderCalls } from "@pokebots/ui/features/conversation/AgentFolders";
import AgentSettingsPanel from "@pokebots/ui/features/conversation/AgentSettingsPanel";
import { AgentSessions } from "@pokebots/ui/features/conversation/threads/AgentSessions";
import { MAIN_THREAD_ID, type ThreadItem } from "@pokebots/ui/features/conversation/threads/thread-types";
import { createStore } from "solid-js";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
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

const ACTIVITY_SESSIONS: ThreadItem[] = [
  {
    id: "s1",
    kind: "side",
    title: "Minimalist UI mockups",
    updatedAt: "2026-11-30T14:54:00.000Z",
    status: { kind: "idle" },
  },
  {
    id: MAIN_THREAD_ID,
    kind: "main",
    title: "Main chat",
    updatedAt: "2026-11-30T14:30:00.000Z",
    status: { kind: "idle" },
  },
  {
    id: "s3",
    kind: "side",
    title: "We don't see the models on side chats",
    updatedAt: "2026-11-30T13:15:00.000Z",
    status: { kind: "idle" },
  },
  {
    id: "s4",
    kind: "side",
    title: "Ready reply without tools",
    updatedAt: "2026-11-30T11:20:00.000Z",
    status: { kind: "idle" },
  },
  {
    id: "s5",
    kind: "side",
    title: "Apify chat status idle activity",
    updatedAt: "2026-11-30T09:10:00.000Z",
    status: { kind: "idle" },
  },
  {
    id: "s6",
    kind: "side",
    title: "Sidebar compact toggle",
    updatedAt: "2026-11-29T18:00:00.000Z",
    status: { kind: "idle" },
  },
];

const ACTIVITY_ARCHIVED: ThreadItem[] = [
  {
    id: "a1",
    kind: "side",
    title: "Old onboarding copy",
    updatedAt: "2026-11-20T10:00:00.000Z",
    status: { kind: "idle" },
  },
  {
    id: "a2",
    kind: "side",
    title: "Launch checklist",
    updatedAt: "2026-11-18T10:00:00.000Z",
    status: { kind: "idle" },
  },
];

/** Minimalist Option C Activity layout: inline model + computer meta, borderless sessions, bottom routines row. */
export const MinimalistActivity: Story = {
  args: {
    width: 340,
    libraryOverview: <div style={{ padding: "8px 0", color: "var(--openbot-text-secondary)" }}>Library content</div>,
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
    overview: (
      <>
        <AgentSessions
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
        <div class="agent-settings-routines-footer">
          <Button variant="ghost" type="button" class="agent-settings-routines-row" onClick={fn()}>
            <span class="agent-settings-routines-label">Routines</span>
            <span class="agent-settings-routines-meta">
              <span class="agent-settings-routines-count">2</span>
              <ChevronRight aria-hidden="true" />
            </span>
          </Button>
        </div>
      </>
    ),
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
