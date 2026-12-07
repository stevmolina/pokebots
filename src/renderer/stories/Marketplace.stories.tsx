import type { McpServerConfig } from "@pokebots/contracts/ipc";
import type { MarketplaceBuiltIn } from "@pokebots/ui/features/marketplace/marketplace-built-ins";
import type { MarketplaceNavigation } from "@pokebots/ui/features/marketplace/marketplace-view";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import {
  STORY_MARKETPLACE_AGENTS,
  STORY_MARKETPLACE_PLUGINS,
  STORY_MARKETPLACE_SKILLS,
  STORY_MCP_SERVERS,
} from "../src/preview/fixtures";
import { LOCAL_SKILL, MarketplaceStory, type StoryProps } from "./marketplace-story-support";
import { CONNECT_OUTCOMES } from "./mcp-connect-stage";

const meta = {
  title: "Settings/Marketplace",
  component: MarketplaceStory,
  args: { outcome: "connects" },
  argTypes: { outcome: { control: "select", options: CONNECT_OUTCOMES } },
  parameters: {
    layout: "fullscreen",
    a11y: { test: "error" },
    viewport: {
      options: {
        marketplaceDesktop: { name: "Marketplace — 1280 × 880", styles: { width: "1280px", height: "880px" } },
        marketplaceNarrow: { name: "Marketplace — 720 × 780", styles: { width: "720px", height: "780px" } },
        marketplacePhone: { name: "Marketplace — 390 × 844", styles: { width: "390px", height: "844px" } },
      },
    },
  },
} satisfies Meta<typeof MarketplaceStory>;

export default meta;
type Story = StoryObj<typeof meta>;

const tab = (value: "agents" | "skills") => (nav: MarketplaceNavigation) =>
  nav.set((draft) => {
    draft.tab = value;
  });

/** A story that opens the window on the page `start` goes to. */
const at = (start: (nav: MarketplaceNavigation) => void, props: Omit<StoryProps, "start"> = {}): Story => ({
  render: (args) => <MarketplaceStory {...props} outcome={args.outcome} start={start} />,
});

export const Apps: Story = {};

export const Narrow: Story = { parameters: { viewport: { defaultViewport: "marketplaceNarrow" } } };

export const Agents = at(tab("agents"));

export const PluginApp = at((nav) => {
  nav.go({ kind: "app", id: STORY_MARKETPLACE_PLUGINS[0]?.slug ?? "" });
});

const plugin = (slug: string) => (nav: MarketplaceNavigation) => nav.go({ kind: "app", id: slug });

/** A key app: the page says which key the host saved, and never shows the key. */
export const PluginKey = at(plugin("resend"), { held: { resend: "connected" } });

/** The server refused the saved sign-in, so the page asks the user to sign in again. */
export const PluginSignInNeeded = at(plugin("notion"), { held: { notion: "signInNeeded" } });

/**
 * Three Notion accounts on a host that keeps a sign-in for each. A message tags an account by its
 * row name, such as `@Notion Work`. One account needs a new sign-in.
 */
export const PluginAccounts = at(plugin("notion"), {
  accounts: {
    notion: [
      { id: "notion-work", name: "Notion Work", signInNeeded: false, signedIn: true, renamable: true },
      { id: "notion-personal", name: "Notion Personal", signInNeeded: false, signedIn: true, renamable: true },
      { id: "notion-client", name: "Notion Acme", signInNeeded: true, signedIn: true, renamable: true },
    ],
  },
});

/** A listing with two ways in: sign-in first, and an API key as the other choice in the dialog. */
export const PluginComposio = at(plugin("composio"), { catalog: ["composio"], held: {} });

/** A desktop app: the server runs in an app on this computer, at a local address. */
export const PluginDesktop = at(plugin("figma"), { held: { figma: "connected" } });

/** Before the install on a Mac: the switch says whether the install asks macOS for each Apple app. */
export const PluginAppleApps = at(plugin("apple-apps"), { macOS: true });

/** After the install on a Mac: the button asks macOS again. */
export const PluginAppleAppsConnected = at(plugin("apple-apps"), {
  macOS: true,
  held: { "apple-apps": "connected" },
});

export const OnePassword = at((nav) => {
  nav.go({ kind: "app", id: "onepassword" });
});

export const GitHub = at((nav) => {
  nav.go({ kind: "app", id: "github" });
});

export const CustomServer = at((nav) => {
  nav.go({ kind: "app", id: `custom:${STORY_MCP_SERVERS[0]?.id ?? ""}` });
});

/** Apps › Add custom: the form of a new MCP server, in the page's own scroll. */
export const CustomServerAdd = at((nav) => {
  nav.go({ kind: "server", id: null });
});

/** Edit on a custom server's page: its stored settings in the same form. */
export const CustomServerEdit = at((nav) => {
  nav.go({ kind: "server", id: STORY_MCP_SERVERS[0]?.id ?? "" });
});

/** The Skills tab: "Your skills" on top, then 6 rows of each catalog group. */
export const Skills = at(tab("skills"));

/** No agent has a skill yet: "Your skills" says what a skill is and how to get one. */
export const SkillsFirstUse = at(tab("skills"), { noSkills: true });

/** A group page: three featured skills, then the group in two columns, with a sort and Load more. */
export const SkillGroup = at((nav) => {
  tab("skills")(nav);
  nav.go({ kind: "skillGroup", group: "coding" });
});

const firstSkillPage = (nav: MarketplaceNavigation) => {
  const listing = STORY_MARKETPLACE_SKILLS[0];
  tab("skills")(nav);
  if (listing) nav.go({ kind: "skill", listing });
};

/** A skill on 12 of 50 agents: the agents section has a search, a switch, Update and Remove for each agent. */
export const SkillPage = at(firstSkillPage, { manyAgents: true });

/** A skill made on this computer: no listing, but the same agents section and dialog. */
export const LocalSkillPage = at((nav) => {
  tab("skills")(nav);
  nav.go({ kind: "localSkill", skillId: LOCAL_SKILL.skillId });
});

/** The agents dialog with 50 agents: a search, "All 50 agents", and one row for each agent. */
export const SkillAgentsDialog = at(firstSkillPage, {
  manyAgents: true,
  dialogSkill: STORY_MARKETPLACE_SKILLS[0]?.id ?? "",
});

export const AgentPage = at((nav) => {
  const listing = STORY_MARKETPLACE_AGENTS[0];
  tab("agents")(nav);
  if (listing) nav.go({ kind: "agent", listing });
});

export const NoMatch = at((nav) =>
  nav.set((draft) => {
    draft.query = "no listing has this name";
  }),
);

export const EmptyCatalog = at(tab("agents"), { empty: true });

/** A member of a joined server: no Add, no Add custom, no install menu and no Connect. */
export const Member: Story = { args: { member: true } };

/** A member of a host that lets only owners and admins connect apps: the page says whom to ask. */
export const MemberPluginApp = at(plugin("cloudflare"), {
  catalog: ["cloudflare"],
  member: true,
  held: {},
  blocked: { reason: "member", host: "Studio" },
});

/** The app has not read yet what the joined server serves: Connect waits, then connects. */
export const PluginAppChecking = at(plugin("cloudflare"), {
  catalog: ["cloudflare"],
  member: true,
  held: {},
  blocked: { reason: "checking" },
});

const connector = (id: string) => at((nav) => nav.go({ kind: "app", id }), { connected: true });

/** A chat channel: one connected Slack workspace. */
export const SlackConnected = connector("slack");

/** A chat channel: a group and a direct chat. */
export const TelegramConnected = connector("telegram");

/** A password vault, connected. */
export const OnePasswordConnected = connector("onepassword");

export const BitwardenConnected = connector("bitwarden");

/* ---------------------------------------------------------------- built in */

/** A custom MCP server on `url`, as a person added it by hand before the integrations were built in. */
const handAdded = (id: string, name: string, url: string): McpServerConfig => ({
  id,
  name,
  transport: "http",
  enabled: true,
  command: "",
  args: [],
  env: [],
  envPassthrough: [],
  workingDirectory: "",
  url,
  headers: [],
});

/** The real catalog apps of the two built-in MCP servers. */
const BUILT_IN_CATALOG = ["second-brain", "rooms"] as const;

const CONNECTED: readonly MarketplaceBuiltIn[] = [
  { id: "brain", state: "connected" },
  { id: "rooms", state: "connected" },
  { id: "computer", state: "connected" },
];

const builtIn = (builtIns: readonly MarketplaceBuiltIn[], props: Omit<StoryProps, "builtIns"> = {}): Story => ({
  render: (args) => (
    <MarketplaceStory catalog={BUILT_IN_CATALOG} held={{}} {...props} builtIns={builtIns} outcome={args.outcome} />
  ),
});

/**
 * Every agent has Second Brain, Rooms and Agent Computer through the Pokebots account. The catalog
 * cards of Second Brain and Rooms say "Built in · Connected" instead of Connect.
 */
export const BuiltInConnected = builtIn(CONNECTED);

/**
 * Steven's computer before the clean-up: the Second Brain catalog app, a hand-added Rooms server and a
 * hand-added Agent Computer server. Each one says that the built-in integration covers it, with Remove.
 */
export const BuiltInDuplicates = builtIn(CONNECTED, {
  held: { "second-brain": "connected" },
  customServers: [
    handAdded("story-room", "Room", "https://rooms.mcpbox.dev/mcp"),
    handAdded("story-agent-computer", "Agent Computer", "https://computer.mcpbox.dev/mcp"),
  ],
});

/** The page of a hand-added Rooms server, with the notice and Remove. */
export const BuiltInDuplicatePage: Story = {
  render: (args) => (
    <MarketplaceStory
      catalog={BUILT_IN_CATALOG}
      held={{}}
      builtIns={CONNECTED}
      customServers={[handAdded("story-room", "Room", "https://rooms.mcpbox.dev/mcp")]}
      outcome={args.outcome}
      start={(nav) => nav.go({ kind: "app", id: "custom:story-room" })}
    />
  ),
};

/** Nobody is signed in to Pokebots on this computer: each row offers the sign-in. */
export const BuiltInSignedOut = builtIn([
  { id: "brain", state: "signedOut" },
  { id: "rooms", state: "signedOut" },
  { id: "computer", state: "signedOut" },
]);

/** On a joined server, the owner signs the server in; a member reads who can turn it on. */
export const BuiltInSignedOutServer = builtIn(
  [
    { id: "brain", state: "signedOut" },
    { id: "rooms", state: "signedOut" },
    { id: "computer", state: "signedOut" },
  ],
  { builtInRemote: true },
);

/** The last call failed: the row says why and when, and offers Reconnect. */
export const BuiltInError = builtIn([
  { id: "brain", state: "connected" },
  { id: "rooms", state: "error", reason: "rejected", failedAt: Date.UTC(2026, 11, 7, 18, 42) },
  { id: "computer", state: "error", reason: "unreachable", failedAt: Date.UTC(2026, 11, 7, 18, 40) },
]);

/**
 * The server's account service has no integrations, but the server has its own Agent Computer key. The
 * two account integrations say so. With all three unavailable, the section is gone.
 */
export const BuiltInUnavailable = builtIn(
  [
    { id: "brain", state: "unavailable" },
    { id: "rooms", state: "unavailable" },
    { id: "computer", state: "connected" },
  ],
  { builtInRemote: true },
);

export const BuiltInConnectedLight: Story = { ...BuiltInConnected, globals: { colorScheme: "light" } };
export const BuiltInErrorLight: Story = { ...BuiltInError, globals: { colorScheme: "light" } };
export const BuiltInDuplicatesLight: Story = { ...BuiltInDuplicates, globals: { colorScheme: "light" } };

const PHONE = { viewport: { value: "marketplacePhone", isRotated: false } };
export const BuiltInConnectedPhone: Story = { ...BuiltInConnected, globals: PHONE };
export const BuiltInSignedOutPhone: Story = { ...BuiltInSignedOut, globals: PHONE };
export const BuiltInErrorPhone: Story = { ...BuiltInError, globals: { ...PHONE, colorScheme: "light" } };
export const BuiltInDuplicatesPhone: Story = { ...BuiltInDuplicates, globals: PHONE };
