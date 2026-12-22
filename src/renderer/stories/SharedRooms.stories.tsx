import { onCleanup } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import {
  CreateRoomDialogView,
  InvitePeopleDialogView,
  JoinRoomDialogView,
} from "../src/features/shared-rooms/SharedRoomDialogViews";
import type { MockSharedRoomsScenario } from "../src/preview/mock-shared-rooms";
import { OpenBotPlayground } from "../src/preview/OpenBotPlayground";
import { STORY_AGENTS } from "./fixtures";

const SELECTION_KEY = "openbot:selected-channel:v1";
/** The first chat that the mock makes for a room. */
const ROOM_CHANNEL = "channel-room_preview_1";

/** The app with the preview's shared room open, in one of its states. */
function RoomApp(props: { scenario?: MockSharedRoomsScenario; open?: boolean }) {
  const previous = window.localStorage.getItem(SELECTION_KEY);
  if (props.open === false) window.localStorage.removeItem(SELECTION_KEY);
  else window.localStorage.setItem(SELECTION_KEY, JSON.stringify({ "user-1": { local: ROOM_CHANNEL } }));
  onCleanup(() => {
    if (previous === null) window.localStorage.removeItem(SELECTION_KEY);
    else window.localStorage.setItem(SELECTION_KEY, previous);
  });
  return <OpenBotPlayground options={{ sharedRooms: props.scenario ?? true }} />;
}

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
export const Invitations: Story = { render: () => <RoomApp open={false} scenario={{ invitations: 5 }} /> };
export const Alone: Story = room({ alone: true });
export const Offline: Story = room({ room: { connection: "offline" } });
export const SignedOut: Story = room({ room: { connection: "signed-out" } });
export const Removed: Story = room({ room: { connection: "removed" } });
export const BotsStopped: Story = room({ room: { stopped: true } });
export const Paused: Story = room({ room: { paused: true } });
export const Member: Story = room({ room: { role: "member" } });
export const LongNames: Story = room({ longNames: true });
export const LongNamesLight: Story = { ...room({ longNames: true }), globals: light };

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
export const NewRoomDialogLight: Story = { ...create, globals: light };

const invitation: Story = {
  render: () => (
    <JoinRoomDialogView
      roomName="Pricing review"
      from="Ben"
      bots={bots}
      server={server}
      onJoin={async () => undefined}
      onDecline={async () => undefined}
      onClose={() => undefined}
    />
  ),
};
export const InvitationDialog: Story = invitation;
export const InvitationDialogLight: Story = { ...invitation, globals: light };

const invite = (failed: boolean): Story => ({
  render: () => (
    <InvitePeopleDialogView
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
