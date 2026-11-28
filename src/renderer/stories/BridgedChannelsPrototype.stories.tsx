import { Toaster } from "@pokebots/ui";
import { createSignal, For, onSettled, Show, untrack } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { WebWorkspace } from "../src/features/web-client/WebWorkspace";
import type { WebRuntimeFactory } from "../src/features/web-client/web-client-context";
import { mockAccountCatalogFetch } from "../src/preview/mock-account-catalog";
import { createMockOpenBot } from "../src/preview/mock-openbot";
import { mockWebRuntimeFor } from "../src/preview/mock-web-runtime";
import {
  BRIDGED_CHANNEL_ID,
  bridgedPreviewOptions,
  createDomQuery,
  JoinRoomDialog,
  OriginCorner,
  OriginInline,
  OriginLabel,
  PlaceAll,
  REMOTE_ORIGIN,
  ShareAcrossServers,
  SharedBadge,
  SidebarSharedMark,
} from "./bridged-channels-prototype";
import { STORY_AGENTS } from "./fixtures";
import { PrototypeApp } from "./prototype-support";
import "../src/features/web-client/web-client.css";
import "./BridgedChannelsPrototype.css";

/*
 * Bridged channels: a channel linked to a room on Rooms, so that people and agents on other Pokebots
 * servers talk in it. Every story renders the real app (desktop `App`, or the web client
 * `WebWorkspace`) on the preview mock with one channel, "launch", and adds only the new parts.
 *
 * - Today: the channel as the app shows it now, for comparison.
 * - A: the server of a remote sender is named after the sender name.
 * - B: the server of a remote sender is a small mark on the corner of the face, named in a tooltip.
 */

type Marking = "today" | "a" | "b";
type SettingsState = "closed" | "today" | "not-linked" | "linked";

interface BridgedViewProps {
  marking: Marking;
  /** False: the chat list, with no chat open (the phone layout shows the list alone). */
  open?: boolean;
  settings?: SettingsState;
  join?: boolean;
}

/** Opens the channel as the user does, then its settings when asked. */
function useOpenChannel(
  root: () => HTMLElement | null,
  settings: () => SettingsState,
  open: () => boolean | undefined,
) {
  onSettled(() => {
    const element = root();
    if (!element) return;
    let opened = untrack(open) === false;
    let settingsOpened = untrack(settings) === "closed";
    const step = () => {
      if (!opened) {
        const row = element.querySelector<HTMLElement>(
          `[data-sidebar-chat="channel:${BRIDGED_CHANNEL_ID}"], [data-chat-id="${BRIDGED_CHANNEL_ID}"] .agent-row`,
        );
        row?.click();
        opened = row !== null;
      }
      if (opened && !settingsOpened) {
        const title = element.querySelector<HTMLButtonElement>(".conversation-header .channel-title");
        title?.click();
        settingsOpened = title !== null;
      }
      if (opened && settingsOpened) observer.disconnect();
    };
    const observer = new MutationObserver(step);
    observer.observe(element, { subtree: true, childList: true });
    step();
    return () => observer.disconnect();
  });
}

const REMOTE_IDS = Object.keys(REMOTE_ORIGIN);
const rowOf = (id: string) => `[data-chat-search-message="${id}"]`;

/** The new parts, put into the real DOM under `root`. */
function BridgedParts(props: { root: () => HTMLElement | null } & BridgedViewProps) {
  const linked = () => props.marking !== "today";
  const sidebarName = createDomQuery(
    props.root,
    `[data-sidebar-chat="channel:${BRIDGED_CHANNEL_ID}"] .sidebar-chat-name, [data-chat-id="${BRIDGED_CHANNEL_ID}"] .agent-row-title strong`,
  );
  const headerName = createDomQuery(props.root, ".conversation-header .channel-header-copy");
  const settingsMembers = createDomQuery(props.root, ".channel-editor > .channel-members:not(.bridged-settings)");
  const settings = () => props.settings ?? "closed";
  return (
    <>
      <Show when={linked()}>
        <PlaceAll targets={sidebarName()} where="append">
          {() => <SidebarSharedMark />}
        </PlaceAll>
        <PlaceAll targets={headerName()} where="append">
          {() => <SharedBadge />}
        </PlaceAll>
      </Show>
      <Show when={settings() === "not-linked" || settings() === "linked"}>
        <PlaceAll targets={settingsMembers()} where="before">
          {() => <ShareAcrossServers linked={settings() === "linked"} />}
        </PlaceAll>
      </Show>
      <Show when={props.marking !== "today"}>
        <For each={REMOTE_IDS}>{(id) => <SenderMark root={props.root} id={id} marking={props.marking} />}</For>
      </Show>
    </>
  );
}

/**
 * The origin mark of one remote message. A: the server name after the sender name. B: a mark on the
 * corner of an agent face, or before a person's name (people have no face in a channel).
 */
function SenderMark(props: { root: () => HTMLElement | null; id: string; marking: Marking }) {
  const server = REMOTE_ORIGIN[props.id];
  const row = rowOf(props.id);
  const targets = createDomQuery(
    props.root,
    props.marking === "a"
      ? `${row} .message-author-name > :first-child`
      : `${row} .message-author-avatar, ${row}[data-author="user"] .message-author-name`,
  );
  const isFace = (target: Element) => target.classList.contains("message-author-avatar");
  return (
    <Show when={server}>
      {(origin) => (
        <PlaceAll
          targets={targets()}
          where={(target) => (props.marking === "a" ? "after" : isFace(target) ? "append" : "prepend")}
        >
          {(target) =>
            props.marking === "a" ? (
              <OriginLabel server={origin()} />
            ) : isFace(target) ? (
              <OriginCorner server={origin()} />
            ) : (
              <OriginInline server={origin()} />
            )
          }
        </PlaceAll>
      )}
    </Show>
  );
}

/** The desktop app with the channel open. */
function DesktopBridgedVariant(props: BridgedViewProps) {
  const [root, setRoot] = createSignal<HTMLElement | null>(null);
  useOpenChannel(
    root,
    () => props.settings ?? "closed",
    () => props.open,
  );
  return (
    <div class="bridged-prototype" ref={(element) => setRoot(element)}>
      <PrototypeApp options={bridgedPreviewOptions()} />
      <BridgedParts root={root} {...props} />
      <Show when={props.join}>
        <JoinRoomDialog agents={STORY_AGENTS.slice(0, 4)} />
      </Show>
    </div>
  );
}

const accountFetch = mockAccountCatalogFetch();

/** The web client over the same mock data, so the browser shows the same channel. */
const bridgedWebRuntime: WebRuntimeFactory = (_accountId, events) =>
  mockWebRuntimeFor(createMockOpenBot(bridgedPreviewOptions("preview")), events);

/** The web client (`openbot.run/app`) with the channel open. */
function WebBridgedVariant(props: BridgedViewProps) {
  const [root, setRoot] = createSignal<HTMLElement | null>(null);
  useOpenChannel(
    root,
    () => props.settings ?? "closed",
    () => props.open,
  );
  return (
    <div class="web-app bridged-prototype" ref={(element) => setRoot(element)}>
      <Toaster />
      <WebWorkspace
        accountId="preview-account"
        accountEmail="steven@example.com"
        accountName="Steven"
        accountFetch={accountFetch}
        onSessionCheck={async () => {}}
        onLogout={async () => {}}
        createRuntime={bridgedWebRuntime}
        language="system"
        onChangeLanguage={() => {}}
        appearance="system"
        onChangeAppearance={() => {}}
      />
      <BridgedParts root={root} {...props} />
      <Show when={props.join}>
        <JoinRoomDialog agents={STORY_AGENTS.slice(0, 4)} />
      </Show>
    </div>
  );
}

const meta = {
  title: "Prototypes/Bridged channels",
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** Today: the channel as the desktop app shows it now. Reference for the chat, header and sidebar. */
export const Today: Story = { name: "Today. Channel chat", render: () => <DesktopBridgedVariant marking="today" /> };

/** Today: the channel settings panel as it is now. */
export const TodaySettings: Story = {
  name: "Today. Channel settings",
  render: () => <DesktopBridgedVariant marking="today" settings="today" />,
};

/** A. The server name stands after the name of each remote sender: "Ledger  Resorsi VPS". */
export const ChatA: Story = {
  name: "A. Server name after the sender",
  render: () => <DesktopBridgedVariant marking="a" />,
};

/** B. A small server mark on the corner of each remote face; the server name is in the tooltip. */
export const ChatB: Story = {
  name: "B. Server mark on the face",
  render: () => <DesktopBridgedVariant marking="b" />,
};

/** Settings, not linked: one sentence and "Link to a room". */
export const SettingsNotLinked: Story = {
  name: "Settings. Not linked",
  render: () => <DesktopBridgedVariant marking="today" settings="not-linked" />,
};

/** Settings, linked: the room, its servers with their marks, Copy invite link and Unlink. */
export const SettingsLinked: Story = {
  name: "Settings. Linked",
  render: () => <DesktopBridgedVariant marking="a" settings="linked" />,
};

/** What a person on another server sees when they open the invite link. */
export const JoinFromInvite: Story = {
  name: "Join from an invite",
  render: () => <DesktopBridgedVariant marking="today" join />,
};

/** Web client: today. */
export const WebToday: Story = { name: "Web. Today", render: () => <WebBridgedVariant marking="today" /> };

/** Web client: today's channel settings. */
export const WebTodaySettings: Story = {
  name: "Web. Today settings",
  render: () => <WebBridgedVariant marking="today" settings="today" />,
};

/** Web client: A. */
export const WebChatA: Story = {
  name: "Web. A. Server name after the sender",
  render: () => <WebBridgedVariant marking="a" />,
};

/** Web client: B. */
export const WebChatB: Story = {
  name: "Web. B. Server mark on the face",
  render: () => <WebBridgedVariant marking="b" />,
};

/** Web client: settings, not linked. */
export const WebSettingsNotLinked: Story = {
  name: "Web. Settings not linked",
  render: () => <WebBridgedVariant marking="today" settings="not-linked" />,
};

/** Web client: settings, linked. */
export const WebSettingsLinked: Story = {
  name: "Web. Settings linked",
  render: () => <WebBridgedVariant marking="a" settings="linked" />,
};

/** Web client: the chat list with the shared channel. Open it at phone width to see the phone list. */
export const WebChatList: Story = {
  name: "Web. Chat list",
  render: () => <WebBridgedVariant marking="a" open={false} />,
};

/** Web client: join from an invite. */
export const WebJoinFromInvite: Story = {
  name: "Web. Join from an invite",
  render: () => <WebBridgedVariant marking="today" join />,
};
