import type { RoomMessage, RoomSummary, RoomsPort, RoomsResult } from "@pokebots/contracts/rooms";
import { RoomsPanel } from "@pokebots/ui/features/rooms/RoomsPanel";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { IntegrationProfiles } from "../src/features/integrations/IntegrationProfiles";
import { StandaloneToolPage } from "../src/features/window/StandaloneToolPage";

const room = {
  id: "r_release",
  name: "Friday release",
  notice: "Final checks and launch day plans",
  paused: false,
  role: "owner",
  unread: 2,
};
const rooms = [
  room,
  { ...room, id: "r_design", name: "Design review", notice: "Feedback on the new home page", unread: 0 },
  { ...room, id: "r_trip", name: "Weekend trip", notice: "Train tickets and dinner plans", role: "member", unread: 0 },
];
const messages: RoomMessage[] = [
  {
    id: 1,
    thread: null,
    author: "Steven",
    kind: "human",
    body: "Let's keep the first release small. @Codex can you check the task board?",
    mentions: ["Codex"],
    at: "2026-11-17T06:00:00Z",
  },
  {
    id: 2,
    thread: null,
    author: "Codex · Steven",
    kind: "agent",
    body: "I claimed the API check. The room memory has our release decision.",
    mentions: [],
    at: "2026-11-17T06:01:00Z",
  },
];
const data: RoomsResult = {
  connected: true,
  rooms,
  room,
  messages,
  memory: {
    version: 1,
    about: "Coordinate the Friday release.",
    decided: "Ship the small release on Friday.",
    open: "Confirm the final API check.",
  },
  agents: [{ label: "Codex · Steven", status: "working", status_note: "Checking the API" }],
  tasks: [
    {
      id: 1,
      title: "Verify the API",
      status: "in_progress",
      claimed_by: "Codex · Steven",
      blocked_reason: null,
      mine: false,
    },
    { id: 2, title: "Read release notes", status: "pending", claimed_by: null, blocked_reason: null, mine: false },
  ],
};
function roomFixture(initial: readonly RoomSummary[]): RoomsPort {
  let available = initial;
  const history = new Map([[room.id, messages]]);
  const waiting = new Map<string, (value: RoomsResult) => void>();
  return async (input) => {
    if (input.kind === "list") return { connected: true, rooms: available };
    if (input.kind === "profile") return { connected: true, profileCode: "7K3M-Q9TD" };
    if (input.kind === "create" || input.kind === "join") {
      const added = {
        ...room,
        id: `preview-${available.length}`,
        name: input.kind === "create" ? input.name : "Book club",
        notice: input.kind === "create" ? input.notice : "Next meeting on Tuesday",
        role: input.kind === "create" ? "owner" : "member",
        unread: 0,
      };
      available = [added, ...available];
      return { connected: true, room: added };
    }
    const selected = available.find((item) => item.id === input.roomId);
    if (!selected) return { connected: false };
    const transcript = history.get(selected.id) ?? [];
    if (input.kind === "read") {
      const { thread } = input;
      return {
        connected: true,
        messages: transcript.filter((item) => thread === undefined || item.thread === thread || item.id === thread),
      };
    }
    if (input.kind === "wait")
      return new Promise<RoomsResult>((resolve) => {
        waiting.set(selected.id, resolve);
      });
    if (input.kind === "send") {
      const message = {
        id: transcript.length + 1,
        author: "Steven",
        kind: "human",
        body: input.body,
        thread: input.thread ?? null,
        mentions: [],
        at: "2026-11-17T06:02:00Z",
      };
      history.set(selected.id, [...transcript, message]);
      waiting.get(selected.id)?.({ connected: true, messages: [message] });
      return { connected: true };
    }
    if (input.kind === "invite") return { connected: true, invite: "https://example.invalid/join/demo" };
    if (input.kind === "resume")
      available = available.map((item) => (item.id === selected.id ? { ...item, paused: false } : item));
    return selected.id === room.id ? { ...data, room: selected } : { connected: true, room: selected };
  };
}
const meta = {
  decorators: [
    (Story) => (
      <StandaloneToolPage onClose={() => {}}>
        <Story />
      </StandaloneToolPage>
    ),
  ],
  title: "Features/Rooms",
  component: RoomsPanel,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof RoomsPanel>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Connected: Story = {
  render: () => (
    <IntegrationProfiles builtIn manual openUrl={() => {}}>
      {(_, controls) => {
        const request = roomFixture(rooms);
        return <RoomsPanel accountControls={controls} request={request} onConnect={() => {}} />;
      }}
    </IntegrationProfiles>
  ),
};
export const Empty: Story = {
  render: () => {
    const request = roomFixture([]);
    return <RoomsPanel request={request} onConnect={() => {}} />;
  },
};
export const Disconnected: Story = {
  render: () => <RoomsPanel request={async () => ({ connected: false })} onConnect={() => {}} />,
};
export const Paused: Story = {
  render: () => {
    const request = roomFixture([{ ...room, paused: true }]);
    return <RoomsPanel request={request} onConnect={() => {}} />;
  },
};
