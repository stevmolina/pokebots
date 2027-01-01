import { LOCAL_SERVER_ID } from "@pokebots/contracts/ipc";
import { isDynamicRecord } from "@pokebots/contracts/runtime-values";
import { SHARED_ROOM_DEFAULT_SETTINGS } from "@pokebots/contracts/shared-rooms";
import { decodeSharedRoomsRequest } from "@pokebots/contracts/shared-rooms-decoding";
import { ROOM_THREADS_CAPABILITY } from "@pokebots/contracts/team-protocol/room-threads-v1";
import { ROOMS_CAPABILITY, ROOMS_ROUTE } from "@pokebots/contracts/team-protocol/rooms-v1";
import { SHARED_ROOM_BOT_PERMISSIONS_CAPABILITY } from "@pokebots/contracts/team-protocol/shared-room-bot-permissions-v1";
import { SHARED_ROOM_MACHINES_CAPABILITY } from "@pokebots/contracts/team-protocol/shared-room-machines-v1";
import { SHARED_ROOMS_CAPABILITY, SHARED_ROOMS_ROUTE } from "@pokebots/contracts/team-protocol/shared-rooms-v1";
import type { TeamApiRequest } from "@pokebots/team-client/team-api-requests";
import { Toaster } from "@pokebots/ui";
import { createSignal, onCleanup, onSettled } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { App } from "../src/App";
import { saveRemoteWorkspaceFrame } from "../src/features/servers/remote-workspace-frame";
import {
  CreateRoomDialogView,
  InvitePeopleDialogView,
  JoinRoomDialogView,
} from "../src/features/shared-rooms/SharedRoomDialogViews";
import { WebWorkspace } from "../src/features/web-client/WebWorkspace";
import type { WebRuntimeFactory } from "../src/features/web-client/web-client-context";
import { mockAccountCatalogFetch } from "../src/preview/mock-account-catalog";
import { createMockPokebots } from "../src/preview/mock-pokebots";
import type { MockSharedRoomsScenario } from "../src/preview/mock-shared-rooms";
import { mockWebRuntimeFor } from "../src/preview/mock-web-runtime";
import { PokebotsPlayground } from "../src/preview/PokebotsPlayground";
import { STORY_AGENT_SUMMARIES, STORY_AGENTS, STORY_SERVERS } from "./fixtures";
import "../src/features/web-client/web-client.css";

const SELECTION_KEY = "openbot:selected-channel:v1";
/** The first chat that the mock makes for a room. */
const ROOM_CHANNEL = "channel-room_preview_1";

/** A private channel, to compare a room with. */
const PRIVATE_CHANNEL = {
  channel: {
    id: "channel-planning",
    name: "planning",
    title: "Next release",
    instructions: "",
    members: STORY_AGENTS.slice(0, 3).map((agent) => ({ agentId: agent.id })),
    leadAgentId: null,
    archived: false,
    revision: 1,
    createdAt: new Date().toISOString(),
  },
  messages: [],
};

/** The app with the preview's shared room open, in one of its states. */
function RoomApp(props: { scenario?: MockSharedRoomsScenario; open?: boolean; privateChannel?: boolean }) {
  const previous = window.localStorage.getItem(SELECTION_KEY);
  if (props.open === false) window.localStorage.removeItem(SELECTION_KEY);
  else window.localStorage.setItem(SELECTION_KEY, JSON.stringify({ "user-1": { local: ROOM_CHANNEL } }));
  onCleanup(() => {
    if (previous === null) window.localStorage.removeItem(SELECTION_KEY);
    else window.localStorage.setItem(SELECTION_KEY, previous);
  });
  return (
    <PokebotsPlayground
      options={{
        sharedRooms: props.scenario ?? true,
        ...(props.privateChannel ? { channels: [PRIVATE_CHANNEL] } : {}),
      }}
    />
  );
}

/** The app with the thread of the seeded room open beside the chat. */
function OpenThread() {
  onSettled(() => {
    const open = () => {
      const row = document.querySelector<HTMLButtonElement>(".room-thread-row");
      if (row) row.click();
      return row !== null;
    };
    const observer = new MutationObserver(() => {
      if (open()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  });
  return <RoomApp scenario={{ thread: true }} />;
}

/** Two rooms of the account: the one that is open as a chat, and one that is not. */
const ACCOUNT_ROOMS = [
  { id: "r_launch_week", name: "Launch week", notice: "", paused: false, role: "owner", unread: 0 },
  { id: "r_design", name: "Design review", notice: "", paused: false, role: "member", unread: 0 },
];

/** The browser composition on a host that has shared rooms and Rooms. */
const webRuntimeWith =
  (capabilities: string[], scenario: MockSharedRoomsScenario = {}): WebRuntimeFactory =>
  (_accountId, events) => {
    const mock = createMockPokebots({ sharedRooms: scenario });
    const base = mockWebRuntimeFor(mock, events);
    const request: TeamApiRequest = async (_method, path, decode, body) => {
      if (path === SHARED_ROOMS_ROUTE)
        return decode(await mock.api.sharedRooms.execute(decodeSharedRoomsRequest(body), LOCAL_SERVER_ID));
      if (path !== ROOMS_ROUTE) throw new Error(`No preview answer for ${path}.`);
      const field = isDynamicRecord(body) ? body : {};
      if (field.kind === "wait") return new Promise(() => {});
      const roomId = field.roomId;
      return decode({
        connected: true,
        rooms: ACCOUNT_ROOMS,
        room: ACCOUNT_ROOMS.find((entry) => entry.id === roomId),
        messages: [],
        memory: null,
        agents: [],
        tasks: [],
      });
    };
    return {
      ...base,
      connect: async (...args) => [...(await base.connect(...args)), ...capabilities],
      // A file named "slow" never finishes. The preview host refuses every other one.
      upload: (file) => (file.name.startsWith("slow") ? new Promise(() => {}) : base.upload(file)),
      admin: { request, download: request, team: mock.api.host },
    };
  };

const webRuntime = webRuntimeWith([SHARED_ROOMS_CAPABILITY, SHARED_ROOM_BOT_PERMISSIONS_CAPABILITY, ROOMS_CAPABILITY]);
const threadRuntime = webRuntimeWith(
  [SHARED_ROOMS_CAPABILITY, SHARED_ROOM_BOT_PERMISSIONS_CAPABILITY, ROOMS_CAPABILITY, ROOM_THREADS_CAPABILITY],
  { thread: true },
);
/** A host from before shared rooms. */
const oldHostRuntime = webRuntimeWith([ROOMS_CAPABILITY]);

const meta = {
  title: "Conversation/Shared rooms",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const light = { colorScheme: "light" };
const room = (scenario?: MockSharedRoomsScenario): Story => ({
  render: () => <RoomApp {...(scenario ? { scenario } : {})} />,
});

export const Room: Story = room();
export const RoomLight: Story = { ...room(), globals: light };
/** A message with a thread: the replies stay out of the main chat. */
export const Thread: Story = room({ thread: true });
export const ThreadLight: Story = { ...room({ thread: true }), globals: light };
export const ThreadOpen: Story = { render: () => <OpenThread /> };
export const ThreadOpenLight: Story = { render: () => <OpenThread />, globals: light };
export const Invitations: Story = { render: () => <RoomApp open={false} scenario={{ invitations: 5 }} /> };
/** An invitation, an unread room, a private channel and bot chats in one list. */
export const Sidebar: Story = { render: () => <RoomApp open={false} privateChannel scenario={{ unread: 2 }} /> };
/** A Rooms service from before aliases, member lists and files. */
export const OldService: Story = room({ features: [] });
export const Alone: Story = room({ alone: true });
/** A room that only I am in, with an invitation that waits for an answer. */
export const Waiting: Story = room({ alone: true, waiting: true });
/** No Rooms account: the new room dialog shows the sign-in. */
export const AccountSignedOut: Story = { render: () => <RoomApp open={false} scenario={{ signedOut: true }} /> };
export const Offline: Story = room({ room: { connection: "offline" } });
export const SignedOut: Story = room({ room: { connection: "signed-out" } });
export const Removed: Story = room({ room: { connection: "removed" } });
export const BotsStopped: Story = room({ room: { stopped: true } });
export const Paused: Story = room({ room: { paused: true } });
export const Member: Story = room({ room: { role: "member" } });
export const BotsPaused: Story = room({ botsPaused: true });
/** A room from before agents worked together by default: its settings offer to turn that on. */
export const NotTogether: Story = room({
  room: { settings: { ...SHARED_ROOM_DEFAULT_SETTINGS, together: false } },
});
/** A room with three synthetic bots showing inherited default and per-bot overrides in the settings panel. */
function PokebotsPermissions(props: { scenario?: MockSharedRoomsScenario }) {
  onSettled(() => {
    const openSettings = () => {
      const button = document.querySelector<HTMLButtonElement>(".channel-header-actions button[aria-expanded]");
      if (button && button.getAttribute("aria-expanded") !== "true") button.click();
      return button !== null;
    };
    const observer = new MutationObserver(() => {
      if (openSettings()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  });
  const [first, second, third] = STORY_AGENTS;
  const botGuests = {
    ...(second ? { [second.id]: "answer" as const } : {}),
    ...(third ? { [third.id]: "off" as const } : {}),
  };
  return (
    <RoomApp
      scenario={{
        extraAgentIds: [second?.id, third?.id].filter((id): id is string => Boolean(id)),
        room: {
          settings: {
            ...SHARED_ROOM_DEFAULT_SETTINGS,
            guests: "work",
            ...(first && Object.keys(botGuests).length ? { botGuests } : {}),
          },
        },
        ...props.scenario,
      }}
    />
  );
}

export const BotPermissions: Story = { render: () => <PokebotsPermissions /> };
export const BotPermissionsLight: Story = { render: () => <PokebotsPermissions />, globals: light };
export const LongNames: Story = room({ longNames: true });
export const LongNamesLight: Story = { ...room({ longNames: true }), globals: light };

/** A bot of another machine of the same account. */
const machineBots = (from: number, id: string, name: string) =>
  STORY_AGENT_SUMMARIES.slice(from, from + 1).map((agent) => ({ ...agent, id, name }));
const PC_BOTS = machineBots(1, "pc-desk", "Desk helper");
const HOME_BOTS = machineBots(2, "home-invoices", "Invoices");

/** This computer, a PC that is online and a home server that is offline, all of one account. */
const MACHINES = STORY_SERVERS.map((server) => ({
  ...server,
  name: server.kind === "local" ? "This Mac" : server.id === "team" ? "PC" : "Home server",
  compatibility: {
    localAppVersion: "1.0.0",
    hostAppVersion: "1.0.0",
    localProtocol: { minimum: 1, maximum: 10 },
    hostProtocol: { minimum: 1, maximum: 10 },
    negotiatedProtocol: 10,
    capabilities: [SHARED_ROOMS_CAPABILITY, SHARED_ROOM_MACHINES_CAPABILITY],
  },
}));

/** The room settings of a person with several machines, with the Add bot list open. */
function MachineBots(props: { pcFails?: boolean }) {
  window.localStorage.setItem(SELECTION_KEY, JSON.stringify({ "user-1": { local: ROOM_CHANNEL } }));
  const home = MACHINES.find((server) => server.name === "Home server");
  if (home) saveRemoteWorkspaceFrame("user-1", home.id, { agents: HOME_BOTS });
  onSettled(() => {
    let opened = false;
    const open = () => {
      if (!document.querySelector(".channel-editor"))
        document.querySelector<HTMLButtonElement>("button.channel-title")?.click();
      const add = document.querySelector<HTMLButtonElement>(
        '[aria-label="Your bots"] .channel-member-add:not(:disabled)',
      );
      if (add && !opened) {
        opened = true;
        add.scrollIntoView({ block: "center" });
        requestAnimationFrame(() => add.click());
      }
      return opened;
    };
    const observer = new MutationObserver(() => {
      if (open()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true });
    return () => observer.disconnect();
  });
  return (
    <PokebotsPlayground
      dependencies={{
        renderApp: () => <App />,
        createMock: (options) => {
          const mock = createMockPokebots(options);
          const { listAgents } = mock.api.agent;
          mock.api.agent.listAgents = async (serverId) => {
            if (serverId !== "team") return listAgents(serverId);
            if (props.pcFails) throw new Error("The PC did not answer.");
            return PC_BOTS;
          };
          // The home server stays off, so the list shows the reason.
          mock.api.servers.retryConnection = () => new Promise<never>(() => undefined);
          const { execute } = mock.api.sharedRooms;
          mock.api.sharedRooms.execute = async (request, serverId) =>
            request.kind === "open" && serverId === "team" ? { connected: true } : execute(request, serverId);
          return mock;
        },
      }}
      options={{ sharedRooms: true, servers: MACHINES }}
    />
  );
}

export const AddBotFromAnyMachine: Story = { render: () => <MachineBots /> };
export const AddBotFromAnyMachineLight: Story = { render: () => <MachineBots />, globals: light };
export const AddBotListFailed: Story = { render: () => <MachineBots pcFails /> };
export const AddBotListFailedLight: Story = { render: () => <MachineBots pcFails />, globals: light };

const bots = STORY_AGENTS.slice(0, 3).map((agent) => ({ id: agent.id, name: agent.name, profile: agent }));
const server = { servers: [], serverId: "local", onChange: () => undefined };
const contacts = [
  { id: "u_ben", name: "Ben", tag: "9c1e", handle: "ben" },
  { id: "u_carla", name: "Carla", tag: "77b0", handle: null },
];
const people = { contacts, onQuery: () => undefined, handles: true };
const me = { id: "u_ana", name: "Ana", tag: "4f2a", code: "7K3M-Q9TD", handle: "ana" };

const create: Story = {
  render: () => (
    <CreateRoomDialogView
      {...people}
      bots={bots}
      server={server}
      initialAgentIds={bots.slice(0, 1).map((bot) => bot.id)}
      onCreate={async () => undefined}
      onJoinLink={async () => undefined}
      onClose={() => undefined}
    />
  ),
};
export const NewRoomDialog: Story = create;

/** A request that the host refuses, or that it has not answered yet. */
const createWith = (onCreate: () => Promise<void>): Story => ({
  render: () => (
    <CreateRoomDialogView
      {...people}
      bots={bots}
      server={server}
      initialAgentIds={[]}
      onCreate={onCreate}
      onJoinLink={onCreate}
      onClose={() => undefined}
    />
  ),
});
export const NewRoomDialogRefused: Story = createWith(async () => {
  throw new Error("Rooms did not answer. Try again.");
});
export const NewRoomDialogBusy: Story = createWith(() => new Promise<void>(() => undefined));
export const NewRoomDialogLight: Story = { ...create, globals: light };

function invitationServer() {
  const [serverId, setServerId] = createSignal("local");
  return {
    servers: [
      { id: "local", name: "Local" },
      { id: "team", name: "Team" },
    ],
    get serverId() {
      return serverId();
    },
    onChange: setServerId,
  };
}

const invitationWith = (mine: typeof bots): Story => ({
  render: () => {
    const choice = invitationServer();
    return (
      <JoinRoomDialogView
        roomName="Pricing review"
        from="Ben"
        bots={mine}
        server={choice}
        onJoin={async () => undefined}
        onDecline={async () => undefined}
        onClose={() => undefined}
      />
    );
  },
});
const invitation = invitationWith(bots);
/** A person with one bot: it is already chosen. */
export const InvitationDialogOneBot: Story = invitationWith(bots.slice(0, 1));
export const InvitationDialog: Story = invitation;
export const InvitationDialogLight: Story = { ...invitation, globals: light };

/** The bots of the chosen server did not load: the dialog says so and offers to try again. */
export const InvitationDialogBotsFailed: Story = {
  render: () => (
    <JoinRoomDialogView
      roomName="Pricing review"
      from="Ben"
      bots={[]}
      botsStatus={{ status: "failed", onRetry: () => undefined }}
      server={invitationServer()}
      onJoin={async () => undefined}
      onDecline={async () => undefined}
      onClose={() => undefined}
    />
  ),
};

const invite = (failed: boolean): Story => ({
  render: () => (
    <InvitePeopleDialogView
      roomName="Design room"
      {...people}
      me={me}
      failed={
        failed
          ? [
              { value: "dana@example.com", reason: "not-found" },
              { value: "@ben", reason: "already-member" },
            ]
          : []
      }
      onInvite={async () => []}
      onLink={async () => "https://rooms.example.com/join/preview"}
      onSaveAlias={async () => undefined}
      onClose={() => undefined}
    />
  ),
});
export const InviteDialog: Story = invite(false);
export const InviteDialogErrors: Story = invite(true);
export const InviteDialogErrorsLight: Story = { ...invite(true), globals: light };

const accountFetch = mockAccountCatalogFetch();
const web = (createRuntime: WebRuntimeFactory): Story => ({
  render: () => (
    <div class="web-app">
      <Toaster />
      <WebWorkspace
        // Ana reads, so her own messages stand on her side.
        accountId="user-1"
        accountEmail="ana@example.com"
        accountName="Ana"
        accountFetch={accountFetch}
        accountSwitcher={{ listSavedAccounts: async () => [], switchAccount: async () => {}, addAccount: () => {} }}
        onSessionCheck={async () => {}}
        onLogout={async () => {}}
        createRuntime={createRuntime}
        language="system"
        onChangeLanguage={() => {}}
        appearance="system"
        onChangeAppearance={() => {}}
      />
    </div>
  ),
});
export const Web: Story = web(webRuntime);
export const WebThread: Story = web(threadRuntime);
export const WebOldHost: Story = web(oldHostRuntime);
