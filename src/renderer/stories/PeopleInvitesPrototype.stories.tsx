import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { PeopleInvitesPrototype } from "./people-invites-prototype";

const meta = {
  title: "Prototypes/People and invites",
  component: PeopleInvitesPrototype,
  parameters: {
    layout: "fullscreen",
    a11y: { test: "error" },
  },
} satisfies Meta<typeof PeopleInvitesPrototype>;

export default meta;
type Story = StoryObj<typeof meta>;

// Direction A: Friends in sidebar
export const A1FriendsSidebarPeople: Story = {
  name: "A1 · Friends in sidebar · People list",
  args: { direction: "friends-sidebar", initialScreen: "people" },
};

export const A2FriendsSidebarProfile: Story = {
  name: "A2 · Friends in sidebar · Person quick card",
  args: { direction: "friends-sidebar", initialScreen: "profile" },
};

export const A3FriendsSidebarInvite: Story = {
  name: "A3 · Friends in sidebar · Invite received",
  args: { direction: "friends-sidebar", initialScreen: "invite" },
};

export const A4FriendsSidebarConversation: Story = {
  name: "A4 · Friends in sidebar · Live conversation",
  args: { direction: "friends-sidebar", initialScreen: "conversation" },
};

export const A5FriendsSidebarSetting: Story = {
  name: "A5 · Friends in sidebar · Agent invite setting",
  args: { direction: "friends-sidebar", initialScreen: "setting" },
};

export const ADesktopFriendsSidebar: Story = {
  name: "A · Desktop app · Friends in sidebar",
  args: { direction: "friends-sidebar", initialScreen: "profile", surface: "desktop" },
};

// Direction B: One "New" sheet
export const B1OneNewSheetPeople: Story = {
  name: 'B1 · One "New" sheet · People list',
  args: { direction: "one-new-sheet", initialScreen: "people" },
};

export const B2OneNewSheetProfile: Story = {
  name: 'B2 · One "New" sheet · Person sheet',
  args: { direction: "one-new-sheet", initialScreen: "profile" },
};

export const B3OneNewSheetInvite: Story = {
  name: 'B3 · One "New" sheet · Invite banner',
  args: { direction: "one-new-sheet", initialScreen: "invite" },
};

export const B4OneNewSheetConversation: Story = {
  name: 'B4 · One "New" sheet · Live conversation',
  args: { direction: "one-new-sheet", initialScreen: "conversation" },
};

export const B5OneNewSheetSetting: Story = {
  name: 'B5 · One "New" sheet · People & agents setting',
  args: { direction: "one-new-sheet", initialScreen: "setting" },
};

export const BDesktopOneNewSheet: Story = {
  name: 'B · Desktop app · One "New" sheet',
  args: { direction: "one-new-sheet", initialScreen: "people", surface: "desktop" },
};

// Direction C: People tab & inbox cards
export const C1PeopleTabList: Story = {
  name: "C1 · People tab & inbox cards · People tab",
  args: { direction: "people-tab-inbox", initialScreen: "people" },
};

export const C2PeopleTabProfile: Story = {
  name: "C2 · People tab & inbox cards · Person pane",
  args: { direction: "people-tab-inbox", initialScreen: "profile" },
};

export const C3PeopleTabInviteCard: Story = {
  name: "C3 · People tab & inbox cards · Invite card in Chats",
  args: { direction: "people-tab-inbox", initialScreen: "invite" },
};

export const C4PeopleTabConversation: Story = {
  name: "C4 · People tab & inbox cards · Live conversation",
  args: { direction: "people-tab-inbox", initialScreen: "conversation" },
};

export const C5PeopleTabSetting: Story = {
  name: "C5 · People tab & inbox cards · Agent quick sheet",
  args: { direction: "people-tab-inbox", initialScreen: "setting" },
};

export const CDesktopPeopleTab: Story = {
  name: "C · Desktop app · People tab & inbox cards",
  args: { direction: "people-tab-inbox", initialScreen: "invite", surface: "desktop" },
};

// Direction D: B's sheet, and C's list only for a few minutes
export const D1TemporaryListOpen: Story = {
  name: "D1 · People that step aside · List is open",
  args: { direction: "temporary-people", initialScreen: "people", peoplePresence: "open" },
};

export const D2TemporaryListHidden: Story = {
  name: "D2 · People that step aside · List has hidden",
  args: { direction: "temporary-people", initialScreen: "people", peoplePresence: "hidden" },
};

export const D3TemporaryInvite: Story = {
  name: "D3 · People that step aside · Invite hides soon",
  args: { direction: "temporary-people", initialScreen: "invite", peoplePresence: "hidden" },
};

export const D4TemporaryInviteKept: Story = {
  name: "D4 · People that step aside · Invite kept in People",
  args: { direction: "temporary-people", initialScreen: "people", peoplePresence: "hidden", heldInvite: true },
};

export const D5TemporaryPersonSheet: Story = {
  name: "D5 · People that step aside · Join from the list",
  args: { direction: "temporary-people", initialScreen: "profile", peoplePresence: "open" },
};

export const DDesktopTemporaryPeople: Story = {
  name: "D · Desktop app · People that step aside",
  args: { direction: "temporary-people", initialScreen: "people", peoplePresence: "open", surface: "desktop" },
};
