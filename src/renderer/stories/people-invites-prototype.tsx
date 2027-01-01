/**
 * Three genuinely different design directions for Pokebots "People and invites",
 * mounted inside the real WebWorkspace (1440 px web + 390 px phone web) and the
 * real desktop App shell (PrototypeApp). Mockups only: zero backend calls.
 */

import { bridgedChannelAuthor } from "@pokebots/contracts/channel-bridge";
import type { ChannelMessage, TeamPresenceMember } from "@pokebots/contracts/ipc";
import { CHANNEL_BRIDGE_CAPABILITY } from "@pokebots/contracts/team-protocol/channel-bridge-v1";
import {
  ArrowLeft,
  Badge,
  Button,
  Check,
  ChevronRight,
  Clock3,
  Input,
  MessageCircle,
  Plus,
  Search,
  SettingsSection,
  ShieldCheck,
  SlidingTabs,
  Switch,
  SwitchField,
  Toaster,
  UserPlus,
  UsersRound,
  X,
} from "@pokebots/ui";
import type { AgentProfile } from "@pokebots/ui/data";
import { AgentAvatar } from "@pokebots/ui/features/agents/AgentAvatar";
import { BridgedServerMark } from "@pokebots/ui/features/channels/ChannelBridgeParts";
import { TeamPersonAvatar } from "@pokebots/ui/features/team/TeamPersonAvatar";
import { type JSX, Portal } from "@solidjs/web";
import { createEffect, createMemo, createSignal, createStore, For, onSettled, Show } from "solid-js";
import { WebWorkspace } from "../src/features/web-client/WebWorkspace";
import type { WebRuntimeFactory } from "../src/features/web-client/web-client-context";
import { STORY_AGENT_SUMMARIES, STORY_AGENTS } from "../src/preview/fixtures";
import { mockAccountCatalogFetch } from "../src/preview/mock-account-catalog";
import { createMockPokebots, type MockPokebotsOptions } from "../src/preview/mock-pokebots";
import { mockWebRuntimeFor } from "../src/preview/mock-web-runtime";
import { PrototypeApp } from "./prototype-support";
import "../src/features/web-client/web-client.css";
import "./PeopleInvitesPrototype.css";

type PrototypeDirection = "friends-sidebar" | "one-new-sheet" | "people-tab-inbox" | "temporary-people";
export type PeoplePresence = "open" | "hidden";
export type PrototypeScreen = "people" | "profile" | "invite" | "conversation" | "setting";
type PrototypeSurface = "web" | "desktop";

interface PrototypeServer {
  key: string;
  name: string;
}

interface PrototypePerson {
  id: string;
  member: TeamPresenceMember;
  server: PrototypeServer;
  statusLabel: string;
  invitableAgentId: string | null;
  invitableAgentName: string | null;
  invitableAgentSummary: string | null;
  recentRooms: readonly { id: string; name: string; when: string }[];
}

const SERVERS = {
  personal: { key: "a09e12bc44f1", name: "Personal VPS" },
  resorsi: { key: "5f3a9c21b0de", name: "Resorsi VPS" },
  contabo: { key: "a1b2c3d4e5f6", name: "Contabo" },
} as const satisfies Record<string, PrototypeServer>;

const CURRENT_USER: TeamPresenceMember = {
  id: "person-steven",
  username: "steven",
  email: "steven@pokebots.dev",
  name: "Steven",
  avatarUrl: null,
  role: "owner",
  createdAt: "2026-01-10T09:00:00.000Z",
  disabled: false,
  online: true,
  typingAgentId: null,
};

const INITIAL_PEOPLE: readonly PrototypePerson[] = [
  {
    id: "vic",
    member: {
      id: "person-vic",
      username: "vic",
      email: "vic@resorsi.com",
      name: "Vic",
      avatarUrl: null,
      role: "member",
      createdAt: "2026-02-01T10:00:00.000Z",
      disabled: false,
      online: true,
      typingAgentId: null,
    },
    server: SERVERS.resorsi,
    statusLabel: "Active now",
    invitableAgentId: "research",
    invitableAgentName: "Research",
    invitableAgentSummary: "Finds reliable sources and compares briefs.",
    recentRooms: [
      { id: "room-q4", name: "Steven & Vic", when: "Live now" },
      { id: "room-launch", name: "Q4 rollout checklist", when: "2d ago" },
    ],
  },
  {
    id: "renzo",
    member: {
      id: "person-renzo",
      username: "renzo",
      email: "renzo@contabo.dev",
      name: "Renzo",
      avatarUrl: null,
      role: "member",
      createdAt: "2026-02-12T10:00:00.000Z",
      disabled: false,
      online: true,
      typingAgentId: null,
    },
    server: SERVERS.contabo,
    statusLabel: "Active now",
    invitableAgentId: "chief",
    invitableAgentName: "Chief",
    invitableAgentSummary: "Coordinates priorities and release steps.",
    recentRooms: [{ id: "room-release", name: "Release notes pass", when: "4d ago" }],
  },
  {
    id: "fede",
    member: {
      id: "person-fede",
      username: "fede",
      email: "fede@pokebots.dev",
      name: "Fede",
      avatarUrl: null,
      role: "member",
      createdAt: "2026-03-04T10:00:00.000Z",
      disabled: false,
      online: true,
      typingAgentId: null,
    },
    server: SERVERS.personal,
    statusLabel: "Active now",
    invitableAgentId: null,
    invitableAgentName: null,
    invitableAgentSummary: null,
    recentRooms: [],
  },
  {
    id: "ana",
    member: {
      id: "person-ana",
      username: "ana",
      email: "ana@pokebots.dev",
      name: "Ana",
      avatarUrl: null,
      role: "member",
      createdAt: "2026-03-19T10:00:00.000Z",
      disabled: false,
      online: false,
      typingAgentId: null,
    },
    server: SERVERS.personal,
    statusLabel: "Last seen 2h ago",
    invitableAgentId: "sales",
    invitableAgentName: "Sales Outbound",
    invitableAgentSummary: "Prepares prospect research and outreach drafts.",
    recentRooms: [{ id: "room-outreach", name: "Partner shortlist", when: "1w ago" }],
  },
];

const SHARED_CHANNEL_ID = "channel-vic";
const accountFetch = mockAccountCatalogFetch();

function agentById(id: string): AgentProfile | undefined {
  return STORY_AGENTS.find((agent) => agent.id === id);
}

/** Builds mock data with the real agents plus one live shared conversation between Steven and Vic. */
function buildPrototypeOptions(): MockPokebotsOptions {
  const now = Date.now();
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
  const lines: Array<[ChannelMessage["author"], string, number, "user" | "assistant"]> = [
    [
      { kind: "member", id: CURRENT_USER.id, name: "Steven" },
      "Hey Vic, hopping in with Chief to double-check the Q4 rollout numbers.",
      6,
      "user",
    ],
    [
      bridgedChannelAuthor({
        kind: "p",
        key: SERVERS.resorsi.key,
        sender: "Vic",
        server: SERVERS.resorsi.name,
        text: "",
      }),
      "Joined! Brought my Research agent too so we can compare both briefs in one thread.",
      5,
      "user",
    ],
    [
      { kind: "agent", id: "chief", name: "Chief" },
      "I loaded your Personal VPS checklist. The launch date and owner columns are ready to compare.",
      4,
      "assistant",
    ],
    [
      bridgedChannelAuthor({
        kind: "a",
        key: SERVERS.resorsi.key,
        sender: "Research",
        server: SERVERS.resorsi.name,
        text: "",
      }),
      "Two milestones shifted by one week on Resorsi VPS. I can draft the clean merged plan here.",
      2,
      "assistant",
    ],
  ];

  return {
    agents: STORY_AGENT_SUMMARIES,
    channels: [
      {
        channel: {
          id: SHARED_CHANNEL_ID,
          name: "Steven & Vic",
          title: "Live shared conversation",
          instructions: "",
          members: STORY_AGENT_SUMMARIES.slice(0, 2).map((agent) => ({ agentId: agent.id })),
          leadAgentId: "chief",
          archived: false,
          revision: 1,
          createdAt: at(12),
          bridge: {
            roomId: "r_steven_vic",
            roomName: "Steven & Vic",
            paused: false,
            servers: [{ ...SERVERS.resorsi, members: ["Vic", "Research"] }],
          },
        },
        messages: lines.map(([author, text, minutesAgo, role], index) => ({
          id: `pi-msg-${index}`,
          channelId: SHARED_CHANNEL_ID,
          sequence: index + 1,
          author,
          taskId: null,
          superseded: false,
          message: {
            id: `pi-msg-${index}`,
            author: role,
            ...(role === "assistant" ? { itemType: "final_answer" } : {}),
            text,
            createdAt: at(minutesAgo),
            status: "completed",
          },
        })),
      },
    ],
  };
}

const prototypeWebRuntime: WebRuntimeFactory = (_accountId, events) => {
  const base = mockWebRuntimeFor(createMockPokebots(buildPrototypeOptions()), events);
  return {
    ...base,
    connect: async (...args) => [...(await base.connect(...args)), CHANNEL_BRIDGE_CAPABILITY],
  };
};

interface ShellDom {
  root: HTMLElement | null;
  sidebar: HTMLElement | null;
  sidebarTop: HTMLElement | null;
  sidebarList: HTMLElement | null;
  sidebarFooter: HTMLElement | null;
  conversationPanel: HTMLElement | null;
  conversationHeader: HTMLElement | null;
  headingGroup: HTMLElement | null;
}

/** Tracks live DOM anchors inside either WebWorkspace or desktop App so portals survive re-renders. */
function createShellDom() {
  const [dom, setDom] = createStore<ShellDom>({
    root: null,
    sidebar: null,
    sidebarTop: null,
    sidebarList: null,
    sidebarFooter: null,
    conversationPanel: null,
    conversationHeader: null,
    headingGroup: null,
  });

  const sync = (root: HTMLElement) => {
    setDom((draft) => {
      draft.sidebar = root.querySelector<HTMLElement>("aside.sidebar");
      draft.sidebarTop = root.querySelector<HTMLElement>(".sidebar-chat-top, .sidebar-topbar");
      draft.sidebarList = root.querySelector<HTMLElement>("nav.sidebar-chat-list, nav.agent-list");
      draft.sidebarFooter = root.querySelector<HTMLElement>(".sidebar-chat-footer");
      draft.conversationPanel = root.querySelector<HTMLElement>(".conversation-panel");
      draft.conversationHeader = root.querySelector<HTMLElement>("header.conversation-header");
      draft.headingGroup = root.querySelector<HTMLElement>("header.conversation-header .conversation-heading-group");
    });
  };

  onSettled(() => {
    const root = dom.root;
    if (!root) return;
    let frame = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => sync(root));
    });
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
    sync(root);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  });

  return {
    dom,
    attach: (element: HTMLElement) => {
      setDom((draft) => {
        draft.root = element;
      });
    },
  };
}

/** Inserts a dedicated wrapper element inside a live shell element and portals Solid JSX into it. */
function SlotPortal(props: {
  target: HTMLElement | null;
  class: string;
  position?: "prepend" | "append" | "after";
  beforeSelector?: string;
  children: JSX.Element;
}) {
  const [host, setHost] = createSignal<HTMLDivElement | null>(null);

  createEffect(
    () => ({
      target: props.target,
      className: props.class,
      position: props.position ?? "append",
      beforeSelector: props.beforeSelector,
    }),
    ({ target, className, position, beforeSelector }) => {
      if (!target) {
        setHost(null);
        return;
      }
      const wrapper = document.createElement("div");
      wrapper.className = className;
      if (position === "after") {
        target.after(wrapper);
      } else if (position === "prepend") {
        const anchor = beforeSelector ? target.querySelector(beforeSelector) : null;
        if (anchor && anchor.parentElement === target) {
          target.insertBefore(wrapper, anchor);
        } else {
          target.prepend(wrapper);
        }
      } else {
        target.append(wrapper);
      }
      setHost(wrapper);
      return () => {
        wrapper.remove();
        setHost(null);
      };
    },
  );

  return (
    <Show when={host()} keyed>
      {(mount) => <Portal mount={mount}>{props.children}</Portal>}
    </Show>
  );
}

function PersonAvatarBadge(props: {
  member: TeamPresenceMember;
  size?: "sm" | "md" | "lg" | "xl";
  surface?: "sidebar" | "surface";
}) {
  return (
    <span class="pi-avatar-wrap" data-size={props.size ?? "md"}>
      <TeamPersonAvatar member={props.member} motion="hover" />
      <span
        class="pi-presence-dot"
        data-online={props.member.online ? "true" : "false"}
        data-surface={props.surface ?? "surface"}
        aria-hidden="true"
      />
    </span>
  );
}

function ServerLabel(props: { server: PrototypeServer }) {
  return (
    <span class="pi-server-chip">
      <BridgedServerMark server={props.server} size="sm" />
      <span>{props.server.name}</span>
    </span>
  );
}

function ParticipantCluster() {
  const vic = INITIAL_PEOPLE[0];
  const chief = agentById("chief");
  const research = agentById("research");
  return (
    <span class="pi-avatar-cluster" aria-hidden="true">
      <TeamPersonAvatar member={CURRENT_USER} motion="hover" />
      <Show when={vic}>{(person) => <TeamPersonAvatar member={person().member} motion="hover" />}</Show>
      <Show when={chief}>{(agent) => <AgentAvatar agent={agent()} motion="hover" />}</Show>
      <Show when={research}>{(agent) => <AgentAvatar agent={agent()} motion="hover" />}</Show>
    </span>
  );
}

function ensureSidebarChatActive(root: HTMLElement | null, chatId: string): boolean {
  if (!root) return false;
  const button = root.querySelector<HTMLButtonElement>(`[data-sidebar-chat="${CSS.escape(chatId)}"]`);
  if (!button) return false;
  if (button.getAttribute("aria-current") === "page") return true;
  button.click();
  return false;
}

function clickSidebarChat(root: HTMLElement | null, chatId: string): boolean {
  if (!root) return false;
  const button = root.querySelector<HTMLButtonElement>(`[data-sidebar-chat="${CSS.escape(chatId)}"]`);
  if (!button) return false;
  button.click();
  return true;
}

export interface PeopleInvitesPrototypeProps {
  direction: PrototypeDirection;
  initialScreen: PrototypeScreen;
  surface?: PrototypeSurface;
  initialPersonId?: string;
  /** Direction D only. "open" shows the people list. "hidden" leaves a quiet row. */
  peoplePresence?: PeoplePresence;
  /** Direction D only. The invite card has already closed, and the quiet row still holds it. */
  heldInvite?: boolean;
}

export function PeopleInvitesPrototype(props: PeopleInvitesPrototypeProps) {
  const shell = createShellDom();
  const [screen, setScreen] = createSignal<PrototypeScreen>(props.initialScreen);
  const [people, setPeople] = createSignal<readonly PrototypePerson[]>(INITIAL_PEOPLE);
  const [selectedPersonId, setSelectedPersonId] = createSignal<string>(props.initialPersonId ?? "vic");
  const [addingEmail, setAddingEmail] = createSignal(false);
  const [emailDraft, setEmailDraft] = createSignal("");
  const [searchQuery, setSearchQuery] = createSignal("");
  const [bringChief, setBringChief] = createSignal(true);
  const [bringTheirAgent, setBringTheirAgent] = createSignal(true);
  const [rosterOpen, setRosterOpen] = createSignal(false);
  const [inviteScope, setInviteScope] = createSignal<"known" | "server">("known");
  const [agentSharing, setAgentSharing] = createStore<Record<string, boolean>>({
    chief: false,
    research: true,
    sales: false,
  });
  const [sidebarTab, setSidebarTab] = createSignal<"chats" | "people">(
    props.direction === "people-tab-inbox" && (props.initialScreen === "people" || props.initialScreen === "profile")
      ? "people"
      : "chats",
  );
  const [peoplePresence, setPeoplePresence] = createSignal<PeoplePresence>(
    props.peoplePresence ??
      (props.direction === "temporary-people" && (props.initialScreen === "people" || props.initialScreen === "profile")
        ? "open"
        : "hidden"),
  );
  const [initialTargetOpened, setInitialTargetOpened] = createSignal(false);

  const selectedPerson = createMemo(() => people().find((person) => person.id === selectedPersonId()) ?? people()[0]);
  const onlinePeople = createMemo(() => people().filter((person) => person.member.online));
  const offlinePeople = createMemo(() => people().filter((person) => !person.member.online));
  const filteredPeople = createMemo(() => {
    const query = searchQuery().trim().toLowerCase();
    if (!query) return people();
    return people().filter((person) => {
      const name = person.member.name?.toLowerCase() ?? "";
      const email = person.member.email?.toLowerCase() ?? "";
      const agent = person.invitableAgentName?.toLowerCase() ?? "";
      return name.includes(query) || email.includes(query) || agent.includes(query);
    });
  });

  /** Which chat row in the real shell should be open behind the current screen. */
  const desiredChatId = createMemo<string | null>(() => {
    const current = screen();
    if (current === "conversation") return `channel:${SHARED_CHANNEL_ID}`;
    if (current === "invite" && props.direction === "one-new-sheet") return `channel:${SHARED_CHANNEL_ID}`;
    if (current === "profile" && props.direction === "people-tab-inbox") return `channel:${SHARED_CHANNEL_ID}`;
    if (current === "setting" && props.direction !== "one-new-sheet") return "agent:research";
    return null;
  });

  // Open the target conversation inside the real shell and confirm it stays selected after hydration.
  createEffect(
    () => ({
      root: shell.dom.root,
      list: shell.dom.sidebarList,
      target: desiredChatId(),
      opened: initialTargetOpened(),
    }),
    ({ root, list, target, opened }) => {
      if (!root || !list || !target || opened) return;
      let attempts = 0;
      const tick = () => {
        attempts += 1;
        if (ensureSidebarChatActive(root, target) && attempts >= 3) {
          setInitialTargetOpened(true);
          window.clearInterval(timer);
        } else if (attempts >= 25) {
          setInitialTargetOpened(true);
          window.clearInterval(timer);
        }
      };
      const timer = window.setInterval(tick, 140);
      tick();
      return () => window.clearInterval(timer);
    },
  );

  const openSharedConversation = () => {
    setScreen("conversation");
    setSidebarTab("chats");
    setRosterOpen(false);
    if (props.direction === "temporary-people") setPeoplePresence("hidden");
    clickSidebarChat(shell.dom.root, `channel:${SHARED_CHANNEL_ID}`);
  };

  const handleAddPerson = () => {
    const email = emailDraft().trim();
    if (!email.includes("@")) return;
    const rawName = email.split("@")[0] ?? "Friend";
    const displayName = rawName.charAt(0).toUpperCase() + rawName.slice(1);
    const created: PrototypePerson = {
      id: `added-${Date.now()}`,
      member: {
        id: `person-${Date.now()}`,
        username: rawName.toLowerCase(),
        email,
        name: displayName,
        avatarUrl: null,
        role: "member",
        createdAt: new Date().toISOString(),
        disabled: false,
        online: true,
        typingAgentId: null,
      },
      server: SERVERS.personal,
      statusLabel: "Invited just now",
      invitableAgentId: null,
      invitableAgentName: null,
      invitableAgentSummary: null,
      recentRooms: [],
    };
    setPeople((current) => [created, ...current]);
    setEmailDraft("");
    setAddingEmail(false);
    setSelectedPersonId(created.id);
  };

  const customHeaderActive = () => screen() === "conversation";
  const paneProfileActive = () => props.direction === "people-tab-inbox" && screen() === "profile";
  const temporaryListOpen = () =>
    props.direction === "temporary-people" &&
    peoplePresence() === "open" &&
    (screen() === "people" || screen() === "profile");
  const sidebarMode = () =>
    (props.direction === "people-tab-inbox" && sidebarTab() === "people") || temporaryListOpen() ? "people" : "chats";
  const showTemporaryList = () => {
    setPeoplePresence("open");
    setScreen("people");
  };
  const hideTemporaryList = () => {
    setPeoplePresence("hidden");
    if (screen() === "profile") setScreen("people");
  };

  const researchAgent = agentById("research");

  return (
    <div
      ref={shell.attach}
      class="pi-shell"
      data-pi-direction={props.direction}
      data-pi-screen={screen()}
      data-pi-custom-header={customHeaderActive() ? "true" : "false"}
      data-pi-pane-profile={paneProfileActive() ? "true" : "false"}
      data-pi-sidebar-mode={sidebarMode()}
    >
      <Show
        when={props.surface === "desktop"}
        fallback={
          <div class="web-app">
            <Toaster />
            <WebWorkspace
              accountId="steven-account"
              accountEmail={CURRENT_USER.email ?? "steven@pokebots.dev"}
              accountName="Steven"
              accountFetch={accountFetch}
              accountSwitcher={{
                listSavedAccounts: async () => [],
                switchAccount: async () => {},
                addAccount: () => {},
              }}
              onSessionCheck={async () => {}}
              onLogout={async () => {}}
              createRuntime={prototypeWebRuntime}
              appearance="dark"
              onChangeAppearance={() => {}}
              language="system"
              onChangeLanguage={() => {}}
            />
          </div>
        }
      >
        <PrototypeApp options={buildPrototypeOptions()} />
      </Show>

      {/* ================================================================
          DIRECTION A: FRIENDS IN SIDEBAR
         ================================================================ */}
      <Show when={props.direction === "friends-sidebar"}>
        {/* A1: People section embedded cleanly inside the real sidebar list */}
        <SlotPortal
          target={shell.dom.sidebarList}
          class="pi-slot-sidebar-friends"
          position="prepend"
          beforeSelector=".sidebar-dock-group"
        >
          <div class="pi-section-bar">
            <span class="pi-section-title">
              <UsersRound size={14} aria-hidden="true" />
              <span>People</span>
              <span class="pi-section-count">{onlinePeople().length} online</span>
            </span>
            <Button
              variant="ghost"
              size="icon-xs"
              type="button"
              aria-label="Add person by email"
              onClick={() => setAddingEmail((open) => !open)}
            >
              <UserPlus size={14} aria-hidden="true" />
            </Button>
          </div>

          <Show when={addingEmail()}>
            <div class="pi-add-email-row">
              <Input
                size="sm"
                type="email"
                value={emailDraft()}
                onValueChange={setEmailDraft}
                placeholder="Add by email..."
                aria-label="Friend email address"
              />
              <Button variant="default" size="sm" type="button" onClick={handleAddPerson}>
                Add
              </Button>
            </div>
          </Show>

          <div class="pi-person-list">
            <For each={people()}>
              {(person) => (
                <button
                  type="button"
                  class="pi-person-row"
                  data-active={screen() === "profile" && selectedPersonId() === person.id ? "true" : "false"}
                  onClick={() => {
                    setSelectedPersonId(person.id);
                    setScreen("profile");
                  }}
                >
                  <PersonAvatarBadge member={person.member} size="sm" surface="sidebar" />
                  <span class="pi-person-copy">
                    <span class="pi-person-line">
                      <span class="pi-person-name">{person.member.name}</span>
                    </span>
                    <span class="pi-person-meta">
                      <BridgedServerMark server={person.server} size="sm" />
                      <span>{person.server.name}</span>
                    </span>
                  </span>
                  <Show when={person.invitableAgentName}>
                    {(agentName) => (
                      <Badge variant="secondary" class="pi-person-tag">
                        {agentName()}
                      </Badge>
                    )}
                  </Show>
                </button>
              )}
            </For>
          </div>
        </SlotPortal>

        {/* A2: Anchored quick popover beside sidebar (bottom sheet on 390 px) */}
        <Show when={screen() === "profile" && selectedPerson()}>
          {(person) => {
            const theirAgent = () =>
              person().invitableAgentId ? agentById(person().invitableAgentId ?? "") : undefined;
            return (
              <div class="pi-a-popover" role="dialog" aria-label={`${person().member.name} profile`}>
                <div class="pi-popover-head">
                  <div class="pi-popover-identity">
                    <PersonAvatarBadge member={person().member} size="lg" />
                    <div>
                      <h2 class="pi-popover-name">{person().member.name}</h2>
                      <div class="pi-popover-sub">
                        {person().statusLabel} · {person().member.email}
                      </div>
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    type="button"
                    aria-label="Close person card"
                    onClick={() => setScreen("people")}
                  >
                    <X size={16} aria-hidden="true" />
                  </Button>
                </div>

                <ServerLabel server={person().server} />

                <Button variant="default" fullWidth type="button" onClick={openSharedConversation}>
                  <MessageCircle size={16} aria-hidden="true" />
                  Join my conversation
                </Button>

                <Show when={theirAgent()}>
                  {(agent) => (
                    <>
                      <div class="pi-divider" />
                      <div class="pi-popover-sub">Invitable agent</div>
                      <div class="pi-agent-invite-card">
                        <div class="pi-agent-invite-info">
                          <span class="pi-agent-md">
                            <AgentAvatar agent={agent()} motion="hover" />
                          </span>
                          <div>
                            <div class="pi-agent-invite-title">{agent().name}</div>
                            <div class="pi-agent-invite-desc">{person().invitableAgentSummary}</div>
                          </div>
                        </div>
                        <Button variant="outline" size="sm" type="button" onClick={openSharedConversation}>
                          Invite
                        </Button>
                      </div>
                    </>
                  )}
                </Show>
              </div>
            );
          }}
        </Show>

        {/* A3: Floating Dynamic Island style invite toast */}
        <Show when={screen() === "invite"}>
          <div class="pi-a-island" role="status" aria-live="polite">
            <PersonAvatarBadge member={CURRENT_USER} size="sm" />
            <div class="pi-a-island-copy">
              <span class="pi-a-island-title">Steven invites you to a conversation</span>
              <span class="pi-a-island-meta">Personal VPS · with Chief</span>
            </div>
            <div class="pi-a-island-actions">
              <Button variant="default" size="sm" type="button" onClick={openSharedConversation}>
                Join
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                type="button"
                aria-label="Dismiss invite"
                onClick={() => setScreen("people")}
              >
                <X size={14} aria-hidden="true" />
              </Button>
            </div>
          </div>
        </Show>

        {/* A4: Minimal live conversation header */}
        <Show when={screen() === "conversation"}>
          <SlotPortal target={shell.dom.headingGroup} class="pi-header-slot" position="prepend">
            <div class="pi-header-a">
              <ParticipantCluster />
              <div class="pi-header-title-wrap">
                <span class="pi-header-title">
                  <span>Steven &amp; Vic</span>
                  <span class="pi-live-dot" aria-hidden="true" />
                  <span class="pi-section-count">Live</span>
                </span>
                <span class="pi-header-sub">Chief, Research · Resorsi VPS</span>
              </div>
              <Button variant="ghost" size="sm" type="button" onClick={() => setScreen("people")}>
                <UserPlus size={14} aria-hidden="true" />
                Invite
              </Button>
            </div>
          </SlotPortal>
        </Show>

        {/* A5: Agent settings drawer with "Let people invite Research" */}
        <Show when={screen() === "setting" && researchAgent}>
          {(agent) => (
            <aside class="pi-a-drawer" role="dialog" aria-label="Research agent sharing settings">
              <div class="pi-sheet-header">
                <div class="pi-popover-identity">
                  <span class="pi-agent-md">
                    <AgentAvatar agent={agent()} motion="hover" />
                  </span>
                  <div>
                    <h2 class="pi-popover-name">{agent().name}</h2>
                    <div class="pi-popover-sub">Agent settings</div>
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  type="button"
                  aria-label="Close agent settings"
                  onClick={() => setScreen("people")}
                >
                  <X size={16} aria-hidden="true" />
                </Button>
              </div>

              <div class="pi-divider" />

              <SettingsSection
                title="Shared conversations"
                description="Choose if friends can see and invite this agent from your profile."
              >
                <SwitchField
                  label="Let people invite Research"
                  description="Shows Research on your profile with an Invite button."
                  checked={agentSharing.research === true}
                  onChange={(checked) =>
                    setAgentSharing((draft) => {
                      draft.research = checked;
                    })
                  }
                />
              </SettingsSection>

              <Show when={agentSharing.research}>
                <SettingsSection title="Who can invite Research">
                  <fieldset class="pi-scope-group" aria-label="Who can invite Research">
                    <button
                      type="button"
                      class="pi-scope-option"
                      data-active={inviteScope() === "known" ? "true" : "false"}
                      onClick={() => setInviteScope("known")}
                    >
                      People I know
                    </button>
                    <button
                      type="button"
                      class="pi-scope-option"
                      data-active={inviteScope() === "server" ? "true" : "false"}
                      onClick={() => setInviteScope("server")}
                    >
                      Same server only
                    </button>
                  </fieldset>
                </SettingsSection>
              </Show>

              <div class="pi-divider" />
              <div class="pi-subtle-note">
                <ShieldCheck aria-hidden="true" />
                <span>Uses your Pokebots account automatically. No extra sign-in needed.</span>
              </div>
            </aside>
          )}
        </Show>
      </Show>

      {/* ================================================================
          DIRECTION B: ONE "NEW" SHEET
         ================================================================ */}
      <Show when={props.direction === "one-new-sheet"}>
        {/* B1 & B2: Single calm "New conversation" sheet (search + online strip + inline profile) */}
        <Show when={screen() === "people" || screen() === "profile"}>
          <div class="pi-scrim">
            <div class="pi-b-sheet" role="dialog" aria-label="New conversation">
              <Show
                when={screen() === "profile" && selectedPerson()}
                fallback={
                  <>
                    <div class="pi-sheet-header">
                      <h2 class="pi-sheet-title">New conversation</h2>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        type="button"
                        aria-label="Close new conversation sheet"
                        onClick={openSharedConversation}
                      >
                        <X size={16} aria-hidden="true" />
                      </Button>
                    </div>

                    <div class="pi-search-box">
                      <Search class="pi-search-icon" aria-hidden="true" />
                      <Input
                        type="search"
                        value={searchQuery()}
                        onValueChange={setSearchQuery}
                        placeholder="Name, email, or agent..."
                        aria-label="Search people or agents"
                      />
                    </div>

                    <div>
                      <div class="pi-popover-sub">Online now</div>
                      <div class="pi-online-strip">
                        <For each={onlinePeople()}>
                          {(person) => (
                            <button
                              type="button"
                              class="pi-online-pill"
                              onClick={() => {
                                setSelectedPersonId(person.id);
                                setScreen("profile");
                              }}
                            >
                              <PersonAvatarBadge member={person.member} size="lg" />
                              <span class="pi-online-pill-name">{person.member.name}</span>
                            </button>
                          )}
                        </For>
                      </div>
                    </div>

                    <div class="pi-person-list">
                      <For each={filteredPeople()}>
                        {(person) => (
                          <button
                            type="button"
                            class="pi-person-row"
                            onClick={() => {
                              setSelectedPersonId(person.id);
                              setScreen("profile");
                            }}
                          >
                            <PersonAvatarBadge member={person.member} size="md" />
                            <span class="pi-person-copy">
                              <span class="pi-person-line">
                                <span class="pi-person-name">{person.member.name}</span>
                              </span>
                              <span class="pi-person-meta">
                                <BridgedServerMark server={person.server} size="sm" />
                                <span>
                                  {person.server.name} · {person.statusLabel}
                                </span>
                              </span>
                            </span>
                            <Show when={person.invitableAgentName}>
                              {(agentName) => <Badge variant="secondary">{agentName()}</Badge>}
                            </Show>
                            <ChevronRight size={16} aria-hidden="true" />
                          </button>
                        )}
                      </For>
                    </div>

                    <div class="pi-divider" />

                    <div class="pi-add-email-row">
                      <Input
                        size="sm"
                        type="email"
                        value={emailDraft()}
                        onValueChange={setEmailDraft}
                        placeholder="Add someone by email..."
                        aria-label="Add someone by email"
                      />
                      <Button variant="secondary" size="sm" type="button" onClick={handleAddPerson}>
                        Add
                      </Button>
                    </div>
                  </>
                }
              >
                {(person) => (
                  <>
                    <div class="pi-sheet-header">
                      <Button variant="ghost" size="sm" type="button" onClick={() => setScreen("people")}>
                        <ArrowLeft size={16} aria-hidden="true" />
                        People
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        type="button"
                        aria-label="Close sheet"
                        onClick={openSharedConversation}
                      >
                        <X size={16} aria-hidden="true" />
                      </Button>
                    </div>

                    <div class="pi-b-profile-center">
                      <PersonAvatarBadge member={person().member} size="xl" />
                      <h2 class="pi-sheet-title">{person().member.name}</h2>
                      <div class="pi-popover-sub">
                        {person().statusLabel} · {person().member.email}
                      </div>
                      <ServerLabel server={person().server} />
                    </div>

                    <div class="pi-divider" />

                    <div>
                      <div class="pi-popover-sub">Include in conversation</div>
                      <div class="pi-chip-row">
                        <button
                          type="button"
                          class="pi-toggle-chip"
                          data-selected={bringChief() ? "true" : "false"}
                          onClick={() => setBringChief((value) => !value)}
                        >
                          <Show when={bringChief()}>
                            <Check size={14} aria-hidden="true" />
                          </Show>
                          <span>My Chief</span>
                        </button>
                        <Show when={person().invitableAgentName}>
                          {(agentName) => (
                            <button
                              type="button"
                              class="pi-toggle-chip"
                              data-selected={bringTheirAgent() ? "true" : "false"}
                              onClick={() => setBringTheirAgent((value) => !value)}
                            >
                              <Show when={bringTheirAgent()}>
                                <Check size={14} aria-hidden="true" />
                              </Show>
                              <span>
                                {person().member.name}&apos;s {agentName()}
                              </span>
                            </button>
                          )}
                        </Show>
                      </div>
                    </div>

                    <Button variant="default" size="lg" fullWidth type="button" onClick={openSharedConversation}>
                      Join my conversation
                    </Button>
                    <div class="pi-subtle-note">
                      <ShieldCheck aria-hidden="true" />
                      <span>Starts a live conversation and notifies {person().member.name} in one tap.</span>
                    </div>
                  </>
                )}
              </Show>
            </div>
          </div>
        </Show>

        {/* B3: Slim full-width top banner inside the chat pane */}
        <Show when={screen() === "invite"}>
          <SlotPortal target={shell.dom.conversationHeader} class="pi-slot-b-banner" position="after">
            <div class="pi-b-banner" role="status" aria-live="polite">
              <div class="pi-b-banner-left">
                <PersonAvatarBadge member={CURRENT_USER} size="sm" />
                <div class="pi-b-banner-copy">
                  <span class="pi-b-banner-title">Steven invites you to a conversation</span>
                  <span class="pi-b-banner-sub">Personal VPS · with Chief</span>
                </div>
              </div>
              <div class="pi-b-banner-actions">
                <Button variant="ghost" size="sm" type="button" onClick={() => setScreen("people")}>
                  Not now
                </Button>
                <Button variant="default" size="sm" type="button" onClick={openSharedConversation}>
                  Join
                </Button>
              </div>
            </div>
          </SlotPortal>
        </Show>

        {/* B4: Centered Grok-style pill in live conversation header + participant popover */}
        <Show when={screen() === "conversation"}>
          <SlotPortal target={shell.dom.headingGroup} class="pi-header-slot" position="prepend">
            <div class="pi-header-b-wrap">
              <button
                type="button"
                class="pi-header-b-pill"
                aria-expanded={rosterOpen() ? "true" : "false"}
                onClick={() => setRosterOpen((open) => !open)}
              >
                <span class="pi-live-dot" aria-hidden="true" />
                <span>Steven &amp; Vic · 2 agents</span>
              </button>
            </div>
          </SlotPortal>

          <Show when={rosterOpen()}>
            <div class="pi-header-b-popover" role="dialog" aria-label="Conversation participants">
              <div class="pi-popover-sub">In this conversation</div>
              <div class="pi-roster-row">
                <span class="pi-roster-left">
                  <PersonAvatarBadge member={CURRENT_USER} size="sm" />
                  <span class="pi-person-name">Steven (You)</span>
                </span>
                <span class="pi-popover-sub">Personal VPS</span>
              </div>
              <Show when={INITIAL_PEOPLE[0]}>
                {(vic) => (
                  <div class="pi-roster-row">
                    <span class="pi-roster-left">
                      <PersonAvatarBadge member={vic().member} size="sm" />
                      <span class="pi-person-name">{vic().member.name}</span>
                    </span>
                    <span class="pi-popover-sub">{vic().server.name}</span>
                  </div>
                )}
              </Show>
              <div class="pi-divider" />
              <Button variant="secondary" size="sm" fullWidth type="button" onClick={() => setScreen("people")}>
                <UserPlus size={14} aria-hidden="true" />
                Invite someone
              </Button>
            </div>
          </Show>
        </Show>

        {/* B5: Central Settings -> People & agents modal (all agents in one calm list) */}
        <Show when={screen() === "setting"}>
          <div class="pi-scrim">
            <div class="pi-b-settings-modal" role="dialog" aria-label="People and invitable agents settings">
              <div class="pi-sheet-header">
                <div>
                  <h2 class="pi-sheet-title">People &amp; agents</h2>
                  <div class="pi-popover-sub">Choose which of your agents people can invite.</div>
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  type="button"
                  aria-label="Close settings"
                  onClick={openSharedConversation}
                >
                  <X size={16} aria-hidden="true" />
                </Button>
              </div>

              <div class="pi-profile-strip">
                <div class="pi-popover-identity">
                  <PersonAvatarBadge member={CURRENT_USER} size="md" />
                  <div>
                    <div class="pi-agent-invite-title">Steven</div>
                    <div class="pi-popover-sub">{CURRENT_USER.email} · Personal VPS</div>
                  </div>
                </div>
                <Badge variant="success-light">One account</Badge>
              </div>

              <SettingsSection
                title="Invitable agents"
                description="Turn on an agent to show it on your profile so friends can bring it into a conversation."
              >
                <div class="pi-agent-toggle-list">
                  <For each={STORY_AGENTS.slice(0, 3)}>
                    {(agent) => (
                      <div class="pi-agent-toggle-row">
                        <div class="pi-agent-invite-info">
                          <span class="pi-agent-md">
                            <AgentAvatar agent={agent} motion="hover" />
                          </span>
                          <div>
                            <div class="pi-agent-invite-title">{agent.name}</div>
                            <div class="pi-agent-invite-desc">{agent.title}</div>
                          </div>
                        </div>
                        <Switch
                          aria-label={`Let people invite ${agent.name}`}
                          checked={Boolean(agentSharing[agent.id])}
                          onChange={(checked) =>
                            setAgentSharing((draft) => {
                              draft[agent.id] = checked;
                            })
                          }
                        />
                      </div>
                    )}
                  </For>
                </div>
              </SettingsSection>

              <div class="pi-subtle-note">
                <ShieldCheck aria-hidden="true" />
                <span>Uses your Pokebots account across chats and shared conversations.</span>
              </div>
            </div>
          </div>
        </Show>
      </Show>

      {/* ================================================================
          DIRECTION C: PEOPLE TAB & INBOX CARDS
         ================================================================ */}
      <Show when={props.direction === "people-tab-inbox"}>
        {/* C0: Chats | People SlidingTabs directly under the sidebar top row */}
        <SlotPortal target={shell.dom.sidebarTop} class="pi-slot-c-tabs" position="after">
          <SlidingTabs.Root
            value={sidebarTab()}
            onChange={(value: string) => {
              const next = value === "people" ? "people" : "chats";
              setSidebarTab(next);
              if (next === "people" && screen() === "invite") setScreen("people");
            }}
          >
            <SlidingTabs.List class="pi-c-tabs-list" aria-label="Sidebar view">
              <SlidingTabs.Trigger value="chats">Chats</SlidingTabs.Trigger>
              <SlidingTabs.Trigger value="people">People ({onlinePeople().length})</SlidingTabs.Trigger>
            </SlidingTabs.List>
          </SlidingTabs.Root>
        </SlotPortal>

        {/* C1: Full People directory inside the sidebar when People tab is active */}
        <Show when={sidebarTab() === "people"}>
          <SlotPortal target={shell.dom.sidebarList} class="pi-slot-people-tab" position="prepend">
            <div class="pi-add-email-row">
              <Input
                size="sm"
                type="email"
                value={emailDraft()}
                onValueChange={setEmailDraft}
                placeholder="Add person by email..."
                aria-label="Add person by email"
              />
              <Button variant="secondary" size="sm" type="button" onClick={handleAddPerson}>
                Add
              </Button>
            </div>

            <div>
              <div class="pi-section-bar">
                <span class="pi-section-title">Online</span>
                <span class="pi-section-count">{onlinePeople().length}</span>
              </div>
              <div class="pi-person-list">
                <For each={onlinePeople()}>
                  {(person) => (
                    <button
                      type="button"
                      class="pi-person-row"
                      data-active={screen() === "profile" && selectedPersonId() === person.id ? "true" : "false"}
                      onClick={() => {
                        setSelectedPersonId(person.id);
                        setScreen("profile");
                        clickSidebarChat(shell.dom.root, `channel:${SHARED_CHANNEL_ID}`);
                      }}
                    >
                      <PersonAvatarBadge member={person.member} size="md" surface="sidebar" />
                      <span class="pi-person-copy">
                        <span class="pi-person-name">{person.member.name}</span>
                        <span class="pi-person-meta">
                          <BridgedServerMark server={person.server} size="sm" />
                          <span>{person.server.name}</span>
                        </span>
                      </span>
                      <Show when={person.invitableAgentName}>
                        {(agentName) => <Badge variant="secondary">{agentName()}</Badge>}
                      </Show>
                    </button>
                  )}
                </For>
              </div>
            </div>

            <div>
              <div class="pi-section-bar">
                <span class="pi-section-title">Offline</span>
                <span class="pi-popover-sub">{offlinePeople().length}</span>
              </div>
              <div class="pi-person-list">
                <For each={offlinePeople()}>
                  {(person) => (
                    <button
                      type="button"
                      class="pi-person-row"
                      data-active={screen() === "profile" && selectedPersonId() === person.id ? "true" : "false"}
                      onClick={() => {
                        setSelectedPersonId(person.id);
                        setScreen("profile");
                        clickSidebarChat(shell.dom.root, `channel:${SHARED_CHANNEL_ID}`);
                      }}
                    >
                      <PersonAvatarBadge member={person.member} size="md" surface="sidebar" />
                      <span class="pi-person-copy">
                        <span class="pi-person-name">{person.member.name}</span>
                        <span class="pi-person-meta">
                          <BridgedServerMark server={person.server} size="sm" />
                          <span>{person.statusLabel}</span>
                        </span>
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </div>
          </SlotPortal>
        </Show>

        {/* C2: Calm full-pane Person Profile inside the main conversation area (no modal) */}
        <Show when={screen() === "profile" && selectedPerson()}>
          {(person) => {
            const theirAgent = () =>
              person().invitableAgentId ? agentById(person().invitableAgentId ?? "") : undefined;
            return (
              <SlotPortal target={shell.dom.conversationPanel} class="pi-slot-pane-profile" position="prepend">
                <div class="pi-c-profile-page">
                  <div class="pi-c-profile-top">
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      onClick={() => {
                        setScreen("people");
                        const back = shell.dom.root?.querySelector<HTMLButtonElement>(".web-phone-back");
                        back?.click();
                      }}
                    >
                      <ArrowLeft size={16} aria-hidden="true" />
                      People
                    </Button>
                    <ServerLabel server={person().server} />
                  </div>

                  <div class="pi-c-profile-hero">
                    <PersonAvatarBadge member={person().member} size="xl" />
                    <h2 class="pi-sheet-title">{person().member.name}</h2>
                    <div class="pi-popover-sub">
                      {person().statusLabel} · {person().member.email}
                    </div>
                    <div class="pi-c-profile-actions">
                      <Button variant="default" type="button" onClick={openSharedConversation}>
                        <MessageCircle size={16} aria-hidden="true" />
                        Join my conversation
                      </Button>
                    </div>
                  </div>

                  <Show when={theirAgent()}>
                    {(agent) => (
                      <div class="pi-c-profile-card">
                        <div class="pi-c-card-label">Agents you can invite</div>
                        <div class="pi-agent-invite-card">
                          <div class="pi-agent-invite-info">
                            <span class="pi-agent-md">
                              <AgentAvatar agent={agent()} motion="hover" />
                            </span>
                            <div>
                              <div class="pi-agent-invite-title">{agent().name}</div>
                              <div class="pi-agent-invite-desc">{person().invitableAgentSummary}</div>
                            </div>
                          </div>
                          <Button variant="outline" size="sm" type="button" onClick={openSharedConversation}>
                            Invite {agent().name}
                          </Button>
                        </div>
                      </div>
                    )}
                  </Show>

                  <Show when={person().recentRooms.length > 0}>
                    <div class="pi-c-profile-card">
                      <div class="pi-c-card-label">Shared conversations</div>
                      <For each={person().recentRooms}>
                        {(room) => (
                          <button type="button" class="pi-c-recent-row" onClick={openSharedConversation}>
                            <span>{room.name}</span>
                            <span class="pi-popover-sub">{room.when}</span>
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
              </SlotPortal>
            );
          }}
        </Show>

        {/* C3: Calm inline invite card at the top of the Chats list like an actionable message */}
        <Show when={screen() === "invite" && sidebarTab() === "chats"}>
          <SlotPortal
            target={shell.dom.sidebarList}
            class="pi-slot-c-inbox-card"
            position="prepend"
            beforeSelector=".sidebar-dock-group"
          >
            <section class="pi-c-invite-card" aria-label="Conversation invite">
              <div class="pi-c-invite-kicker">
                <span class="pi-live-dot" aria-hidden="true" />
                <span>Live invite · Just now</span>
              </div>
              <div class="pi-c-invite-head">
                <PersonAvatarBadge member={CURRENT_USER} size="md" />
                <div>
                  <div class="pi-agent-invite-title">Steven invites you to a conversation</div>
                  <div class="pi-agent-invite-desc">Personal VPS · with Chief</div>
                </div>
              </div>
              <div class="pi-c-invite-actions">
                <Button variant="outline" size="sm" type="button" onClick={() => setScreen("people")}>
                  Decline
                </Button>
                <Button variant="default" size="sm" type="button" onClick={openSharedConversation}>
                  Join
                </Button>
              </div>
            </section>
          </SlotPortal>
        </Show>

        {/* C4: Clean split header in the live conversation */}
        <Show when={screen() === "conversation"}>
          <SlotPortal target={shell.dom.headingGroup} class="pi-header-slot" position="prepend">
            <div class="pi-header-c">
              <div class="pi-header-title-wrap">
                <span class="pi-header-title">
                  <span>With Vic</span>
                  <span class="pi-live-dot" aria-hidden="true" />
                </span>
                <span class="pi-header-sub">Resorsi VPS · 2 people, 2 agents</span>
              </div>
              <div class="pi-header-c-right">
                <ParticipantCluster />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  type="button"
                  aria-label="Invite another person"
                  onClick={() => {
                    setSidebarTab("people");
                    setScreen("people");
                  }}
                >
                  <Plus size={16} aria-hidden="true" />
                </Button>
              </div>
            </div>
          </SlotPortal>
        </Show>

        {/* C5: Compact Agent Quick Sheet popover dropped from the agent header */}
        <Show when={screen() === "setting" && researchAgent}>
          {(agent) => (
            <div class="pi-c-quick-sheet" role="dialog" aria-label="Research sharing quick sheet">
              <div class="pi-sheet-header">
                <div class="pi-popover-identity">
                  <span class="pi-agent-md">
                    <AgentAvatar agent={agent()} motion="hover" />
                  </span>
                  <div>
                    <div class="pi-agent-invite-title">{agent().name}</div>
                    <div class="pi-popover-sub">Sharing</div>
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  type="button"
                  aria-label="Close sharing quick sheet"
                  onClick={() => setScreen("people")}
                >
                  <X size={14} aria-hidden="true" />
                </Button>
              </div>

              <SwitchField
                label="Let people invite Research"
                description="Friends can invite Research from your profile."
                checked={agentSharing.research === true}
                onChange={(checked) =>
                  setAgentSharing((draft) => {
                    draft.research = checked;
                  })
                }
              />

              <Show when={agentSharing.research}>
                <fieldset class="pi-scope-group" aria-label="Who can invite Research">
                  <button
                    type="button"
                    class="pi-scope-option"
                    data-active={inviteScope() === "known" ? "true" : "false"}
                    onClick={() => setInviteScope("known")}
                  >
                    People I know
                  </button>
                  <button
                    type="button"
                    class="pi-scope-option"
                    data-active={inviteScope() === "server" ? "true" : "false"}
                    onClick={() => setInviteScope("server")}
                  >
                    Shared servers
                  </button>
                </fieldset>
              </Show>

              <div class="pi-divider" />
              <div class="pi-subtle-note">
                <ShieldCheck aria-hidden="true" />
                <span>One Pokebots account · no extra sign-in</span>
              </div>
            </div>
          )}
        </Show>
      </Show>

      {/* ================================================================
          DIRECTION D: B's sheet, with C's list only while you need it
         ================================================================ */}
      <Show when={props.direction === "temporary-people"}>
        <Show when={temporaryListOpen()}>
          <SlotPortal target={shell.dom.sidebarList} class="pi-slot-people-tab" position="prepend">
            <div class="pi-hide-bar">
              <div class="pi-hide-bar-copy">
                <span class="pi-hide-title">
                  <UsersRound size={14} aria-hidden="true" />
                  <span>People</span>
                </span>
                <span class="pi-hide-note">Hides in 4 min</span>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                type="button"
                aria-label="Close people list"
                onClick={hideTemporaryList}
              >
                <X size={16} aria-hidden="true" />
              </Button>
            </div>

            <div class="pi-add-email-row">
              <Input
                size="sm"
                type="email"
                value={emailDraft()}
                onValueChange={setEmailDraft}
                placeholder="Add person by email..."
                aria-label="Add person by email"
              />
              <Button variant="secondary" size="sm" type="button" onClick={handleAddPerson}>
                Add
              </Button>
            </div>

            <div class="pi-person-list">
              <For each={people()}>
                {(person) => (
                  <button
                    type="button"
                    class="pi-person-row"
                    data-active={screen() === "profile" && selectedPersonId() === person.id ? "true" : "false"}
                    onClick={() => {
                      setSelectedPersonId(person.id);
                      setScreen("profile");
                    }}
                  >
                    <PersonAvatarBadge member={person.member} size="md" surface="sidebar" />
                    <span class="pi-person-copy">
                      <span class="pi-person-name">{person.member.name}</span>
                      <span class="pi-person-meta">
                        <BridgedServerMark server={person.server} size="sm" />
                        <span>
                          {person.server.name} · {person.statusLabel}
                        </span>
                      </span>
                    </span>
                    <Show when={person.invitableAgentName}>
                      {(agentName) => (
                        <Badge variant="secondary" class="pi-person-tag">
                          {agentName()}
                        </Badge>
                      )}
                    </Show>
                  </button>
                )}
              </For>
            </div>
          </SlotPortal>
        </Show>

        <Show when={peoplePresence() === "hidden"}>
          <SlotPortal target={shell.dom.sidebarFooter} class="pi-slot-quiet-people" position="append">
            <button type="button" class="pi-quiet-people" onClick={showTemporaryList}>
              <span class="pi-quiet-faces" aria-hidden="true">
                <For each={onlinePeople().slice(0, 3)}>
                  {(person) => <PersonAvatarBadge member={person.member} size="sm" surface="sidebar" />}
                </For>
              </span>
              <span class="pi-person-copy">
                <span class="pi-person-name">People</span>
                <span class="pi-person-meta">
                  <Show when={props.heldInvite} fallback={`Hidden · ${onlinePeople().length} online`}>
                    <span>1 invite · hidden here</span>
                  </Show>
                </span>
              </span>
              <Show when={props.heldInvite}>
                <span class="pi-live-dot" aria-hidden="true" />
              </Show>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </SlotPortal>
        </Show>

        <Show when={screen() === "profile" && selectedPerson()}>
          {(person) => (
            <div class="pi-scrim">
              <div class="pi-b-sheet" role="dialog" aria-label={`${person().member.name}`}>
                <div class="pi-sheet-header">
                  <Button variant="ghost" size="sm" type="button" onClick={() => setScreen("people")}>
                    <ArrowLeft size={16} aria-hidden="true" />
                    People
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    type="button"
                    aria-label="Close sheet"
                    onClick={() => setScreen("people")}
                  >
                    <X size={16} aria-hidden="true" />
                  </Button>
                </div>

                <div class="pi-b-profile-center">
                  <PersonAvatarBadge member={person().member} size="xl" />
                  <h2 class="pi-sheet-title">{person().member.name}</h2>
                  <div class="pi-popover-sub">
                    {person().statusLabel} · {person().member.email}
                  </div>
                  <ServerLabel server={person().server} />
                </div>

                <div class="pi-divider" />

                <div>
                  <div class="pi-popover-sub">Include in conversation</div>
                  <div class="pi-chip-row">
                    <button
                      type="button"
                      class="pi-toggle-chip"
                      data-selected={bringChief() ? "true" : "false"}
                      onClick={() => setBringChief((value) => !value)}
                    >
                      <Show when={bringChief()}>
                        <Check size={14} aria-hidden="true" />
                      </Show>
                      <span>My Chief</span>
                    </button>
                    <Show when={person().invitableAgentName}>
                      {(agentName) => (
                        <button
                          type="button"
                          class="pi-toggle-chip"
                          data-selected={bringTheirAgent() ? "true" : "false"}
                          onClick={() => setBringTheirAgent((value) => !value)}
                        >
                          <Show when={bringTheirAgent()}>
                            <Check size={14} aria-hidden="true" />
                          </Show>
                          <span>
                            {person().member.name}&apos;s {agentName()}
                          </span>
                        </button>
                      )}
                    </Show>
                  </div>
                </div>

                <Button variant="default" size="lg" fullWidth type="button" onClick={openSharedConversation}>
                  Join my conversation
                </Button>
                <div class="pi-subtle-note">
                  <Clock3 aria-hidden="true" />
                  <span>The people list hides after you join. Open it again from the bottom of Chats.</span>
                </div>
              </div>
            </div>
          )}
        </Show>

        <Show when={screen() === "invite" && !props.heldInvite}>
          <SlotPortal
            target={shell.dom.sidebarList}
            class="pi-slot-c-inbox-card"
            position="prepend"
            beforeSelector=".sidebar-dock-group"
          >
            <section class="pi-c-invite-card" aria-label="Conversation invite">
              <div class="pi-c-invite-kicker">
                <Clock3 size={14} aria-hidden="true" />
                <span>Hides in 4 min · Just now</span>
              </div>
              <div class="pi-c-invite-head">
                <PersonAvatarBadge member={CURRENT_USER} size="md" />
                <div>
                  <div class="pi-agent-invite-title">Steven invites you to a conversation</div>
                  <div class="pi-agent-invite-desc">Personal VPS · with Chief</div>
                </div>
              </div>
              <div class="pi-c-invite-actions">
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={() => {
                    setPeoplePresence("hidden");
                    setScreen("people");
                  }}
                >
                  Close
                </Button>
                <Button variant="default" size="sm" type="button" onClick={openSharedConversation}>
                  Join
                </Button>
              </div>
            </section>
          </SlotPortal>
        </Show>
      </Show>
    </div>
  );
}
