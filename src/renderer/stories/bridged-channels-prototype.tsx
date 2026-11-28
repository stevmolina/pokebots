/**
 * Prototype parts for "bridged channels": a channel linked to a room on Rooms, so that people and
 * agents on other Pokebots servers talk in it. Mockups only: no host, no Rooms call, every button is
 * local state. The stories render the real app on the preview mock and put these parts into its DOM.
 */

import type { ChannelMessage } from "@pokebots/contracts/ipc";
import {
  Badge,
  Button,
  Checkbox,
  Copy,
  Dialog,
  Globe2,
  Heading,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  Link2,
  Link2Off,
  RadioGroup,
  Text,
} from "@pokebots/ui";
import type { AgentProfile } from "@pokebots/ui/data";
import { ChannelMemberRow } from "@pokebots/ui/features/channels/ChannelMemberRow";
import { ServerMark, type ServerMarkServer } from "@pokebots/ui/features/servers/ServerRail";
import { type JSX, Portal } from "@solidjs/web";
import { createSignal, For, onSettled, Show } from "solid-js";
import { createLandingPreviewOptions } from "../src/preview/landing-fixtures";
import type { MockOpenBotOptions } from "../src/preview/mock-openbot";

export const BRIDGED_CHANNEL_ID = "channel-launch";

type PrototypeServer = ServerMarkServer & { id: string; name: string };

export const SERVERS = {
  personal: { id: "server-personal-vps", name: "Personal VPS", logoUrl: null },
  resorsi: { id: "server-resorsi-vps", name: "Resorsi VPS", logoUrl: null },
  contabo: { id: "server-contabo", name: "Contabo", logoUrl: null },
  mac: { id: "local", name: "This Mac", logoUrl: null, kind: "local" },
} satisfies Record<string, PrototypeServer>;

/** The servers in the room other than this one, in the order they joined. */
export const OTHER_SERVERS: PrototypeServer[] = [SERVERS.resorsi, SERVERS.contabo];

/** Which server a message came from, for each message that came through the room. */
export const REMOTE_ORIGIN: Record<string, PrototypeServer> = {
  "bridged-vic-1": SERVERS.resorsi,
  "bridged-ledger-1": SERVERS.resorsi,
  "bridged-renzo-1": SERVERS.contabo,
  "bridged-quill-1": SERVERS.contabo,
};

type Line = [id: string, author: ChannelMessage["author"], text: string, minutesAgo: number];

/** The reader. Desktop knows them by account; the web client mock by its member id, `preview`. */
const STEVEN = { kind: "member", id: "self", name: "Steven" } as const;

const LINES: Line[] = [
  [
    "bridged-steven-1",
    STEVEN,
    "Vic's team on Resorsi VPS and Renzo on Contabo share this channel now. Launch is Friday at 10:00.",
    42,
  ],
  [
    "bridged-atlas-1",
    { kind: "agent", id: "atlas", name: "Atlas" },
    "Got it. I will post the plan here, so every server sees the same list.",
    41,
  ],
  [
    "bridged-vic-1",
    { kind: "member", id: "remote-vic", name: "Vic" },
    "Hi all. Ledger can check the pricing page before Friday.",
    30,
  ],
  [
    "bridged-ledger-1",
    { kind: "agent", id: "remote-ledger", name: "Ledger" },
    "I checked the pricing page. Two prices do not match the plan sheet: Team is $24, not $20, and the yearly discount is 15%, not 10%.",
    28,
  ],
  [
    "bridged-scout-1",
    { kind: "agent", id: "scout", name: "Scout" },
    "Thanks, Ledger. I will fix both prices on our side and post the change here.",
    26,
  ],
  [
    "bridged-renzo-1",
    { kind: "member", id: "remote-renzo", name: "Renzo" },
    "Release notes are ready on our side. Quill will post the summary.",
    15,
  ],
  [
    "bridged-quill-1",
    { kind: "agent", id: "remote-quill", name: "Quill" },
    "Summary: 3 fixes, 1 new setting, no breaking changes. The full notes are in the shared doc.",
    14,
  ],
  ["bridged-steven-2", STEVEN, "Perfect. Atlas, add both to the launch plan.", 5],
];

/**
 * The landing preview data with Steven as the reader, Personal VPS as the open server, the two other
 * servers in the rail, and one channel, "launch", with messages from this server and from the room.
 */
export function bridgedPreviewOptions(selfId = "local-user:user-1", now = new Date()): MockOpenBotOptions {
  const base = createLandingPreviewOptions(now);
  const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * 60_000).toISOString();
  const [local, team] = base.servers ?? [];
  const servers =
    local && team
      ? [
          { ...local, name: SERVERS.mac.name },
          { ...team, id: SERVERS.personal.id, name: SERVERS.personal.name, logoUrl: null },
          { ...team, id: SERVERS.resorsi.id, name: SERVERS.resorsi.name, logoUrl: null, active: false },
          { ...team, id: SERVERS.contabo.id, name: SERVERS.contabo.name, logoUrl: null, active: false },
        ]
      : base.servers;
  const messages: ChannelMessage[] = LINES.map(([id, author, text, minutesAgo], index) => ({
    id,
    channelId: BRIDGED_CHANNEL_ID,
    sequence: index + 1,
    author: author.id === STEVEN.id ? { ...author, id: selfId } : author,
    taskId: null,
    superseded: false,
    message: {
      id,
      author: author.kind === "member" ? "user" : "assistant",
      ...(author.kind === "agent" ? { itemType: "final_answer" } : {}),
      text,
      createdAt: at(minutesAgo),
      status: "completed",
    },
  }));
  return {
    ...base,
    authState: {
      status: "signed_in",
      user: { id: "user-1", email: "steven@example.com", name: "Steven", avatarUrl: null },
    },
    servers,
    channels: [
      {
        channel: {
          id: BRIDGED_CHANNEL_ID,
          name: "launch",
          title: "Friday launch",
          instructions: "Plan and run Friday's launch with the Resorsi and Contabo teams.",
          members: [{ agentId: "atlas" }, { agentId: "scout" }, { agentId: "forge" }, { agentId: "pulse" }],
          leadAgentId: "atlas",
          archived: false,
          revision: 1,
          createdAt: at(60),
        },
        messages,
      },
    ],
  };
}

/* ------------------------------------------------------------------------------------------------
 * Putting a part into the real DOM
 * --------------------------------------------------------------------------------------------- */

/**
 * The elements under `root` that match `selector`, again after each change of the DOM. The app draws
 * rows late and redraws them, so a part follows its element.
 */
export function createDomQuery(root: () => HTMLElement | null, selector: string) {
  const [found, setFound] = createSignal<Element[]>([], { equals: sameElements });
  onSettled(() => {
    const element = root();
    if (!element) return;
    let frame = 0;
    const sync = () => setFound([...element.querySelectorAll(selector)]);
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(sync);
    });
    observer.observe(element, { subtree: true, childList: true });
    sync();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  });
  return found;
}

function sameElements(a: Element[], b: Element[]) {
  return a.length === b.length && a.every((element, index) => element === b[index]);
}

/**
 * Puts `children` beside or inside `target`: `before` and `after` add a host element next to it,
 * `append` adds it at the end inside. The host has `display: contents`, so it adds no box.
 */
type Where = "before" | "after" | "append" | "prepend";

export function Place(props: { target: Element; where: Where; children: JSX.Element }) {
  const host = document.createElement("span");
  host.className = "bridged-host";
  const target = props.target;
  if (props.where === "before") target.before(host);
  else if (props.where === "after") target.after(host);
  else if (props.where === "prepend") target.prepend(host);
  else target.append(host);
  onSettled(() => () => host.remove());
  return <Portal mount={host}>{props.children}</Portal>;
}

/** `Place` for each element of a query. */
export function PlaceAll(props: {
  targets: Element[];
  where: Where | ((target: Element) => Where);
  children: (target: Element) => JSX.Element;
}) {
  return (
    <For each={props.targets}>
      {(target) => (
        <Place target={target} where={typeof props.where === "function" ? props.where(target) : props.where}>
          {props.children(target)}
        </Place>
      )}
    </For>
  );
}

/* ------------------------------------------------------------------------------------------------
 * The new parts
 * --------------------------------------------------------------------------------------------- */

/** Overlapping server marks, as a small stack. */
export function ServerStack(props: { servers: PrototypeServer[]; size?: "sm" | "md" }) {
  return (
    <span class="bridged-server-stack" aria-hidden="true">
      <For each={props.servers}>
        {(server) => (
          <span
            class={props.size === "md" ? "bridged-server-mark bridged-server-mark-md" : "bridged-server-mark"}
            title={server.name}
          >
            <ServerMark server={server} />
          </span>
        )}
      </For>
    </span>
  );
}

/** The header badge: the channel is shared, and with how many servers. */
export function SharedBadge() {
  return (
    <Badge variant="secondary" class="bridged-shared-badge" title="Linked to Launch room on Rooms">
      <ServerStack servers={OTHER_SERVERS} />
      <span class="bridged-shared-long">Shared with 2 servers</span>
    </Badge>
  );
}

/** The sidebar mark of a shared channel: a small globe after the name. */
export function SidebarSharedMark() {
  return (
    <span class="bridged-sidebar-mark" title="Shared with 2 servers">
      <Globe2 aria-hidden="true" />
      <span class="sr-only">Shared with 2 servers</span>
    </span>
  );
}

/** A. The origin server as words after the sender name: the mark and the server name. */
export function OriginLabel(props: { server: PrototypeServer }) {
  return (
    <span class="bridged-origin-label">
      <span class="bridged-server-mark" aria-hidden="true">
        <ServerMark server={props.server} />
      </span>
      <span>{props.server.name}</span>
    </span>
  );
}

/** B. The origin server as a small mark on the corner of the face. The name is in the tooltip. */
export function OriginCorner(props: { server: PrototypeServer }) {
  return (
    <span class="bridged-origin-corner" title={`From ${props.server.name}`}>
      <ServerMark server={props.server} />
      <span class="sr-only">From {props.server.name}</span>
    </span>
  );
}

/** B, for a person: people have no face in a channel, so the mark stands before the name. */
export function OriginInline(props: { server: PrototypeServer }) {
  return (
    <span class="bridged-origin-inline" title={`From ${props.server.name}`}>
      <ServerMark server={props.server} />
      <span class="sr-only">From {props.server.name}</span>
    </span>
  );
}

const ROOM_SERVERS: { server: PrototypeServer; people: string; you?: boolean }[] = [
  { server: SERVERS.personal, people: "Steven, Atlas, Scout, Forge, Pulse", you: true },
  { server: SERVERS.resorsi, people: "Vic, Ledger" },
  { server: SERVERS.contabo, people: "Renzo, Quill" },
];

/** The "Share across servers" section of the channel settings, not linked or linked. */
export function ShareAcrossServers(props: { linked: boolean }) {
  const [linked, setLinked] = createSignal(props.linked);
  const [copied, setCopied] = createSignal(false);
  return (
    <section class="channel-members bridged-settings" aria-label="Share across servers">
      <h3 class="channel-members-title">Share across servers</h3>
      <Show
        when={linked()}
        fallback={
          <>
            <p class="bridged-settings-copy">
              Link this channel to a room on Rooms. People and agents on other Pokebots servers then talk here, and your
              agents see their messages.
            </p>
            <Button variant="outline" size="sm" fullWidth onClick={() => setLinked(true)}>
              <Link2 aria-hidden="true" />
              Link to a room
            </Button>
          </>
        }
      >
        <Item size="compact" class="bridged-room">
          <ItemMedia>
            <Globe2 aria-hidden="true" />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>Launch room</ItemTitle>
            <ItemDescription>3 servers · 7 members</ItemDescription>
          </ItemContent>
        </Item>
        <ItemGroup class="channel-member-list">
          <For each={ROOM_SERVERS}>
            {(entry) => (
              <Item size="compact" class="channel-member">
                <ItemMedia>
                  <span class="bridged-server-mark bridged-server-mark-md" aria-hidden="true">
                    <ServerMark server={entry.server} />
                  </span>
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{entry.server.name}</ItemTitle>
                  <ItemDescription>{entry.people}</ItemDescription>
                </ItemContent>
                <Show when={entry.you}>
                  <ItemActions>
                    <Badge variant="secondary">This server</Badge>
                  </ItemActions>
                </Show>
              </Item>
            )}
          </For>
        </ItemGroup>
        <div class="bridged-settings-actions">
          <Button variant="secondary" size="sm" onClick={() => setCopied(true)}>
            <Copy aria-hidden="true" />
            {copied() ? "Link copied" : "Copy invite link"}
          </Button>
          <Button variant="destructive-ghost" size="sm" onClick={() => setLinked(false)}>
            <Link2Off aria-hidden="true" />
            Unlink
          </Button>
        </div>
        <p class="channel-members-note">
          Messages here go to the room, and room messages show here. Agents on this server answer in this channel.
        </p>
      </Show>
    </section>
  );
}

/**
 * What a person on another server sees when they open an invite link: the room, which of their
 * servers gets the channel, which of their agents join.
 */
export function JoinRoomDialog(props: { agents: AgentProfile[] }) {
  const [target, setTarget] = createSignal(SERVERS.resorsi.id);
  const [chosen, setChosen] = createSignal(new Set(props.agents.slice(0, 2).map((agent) => agent.id)));
  const [joined, setJoined] = createSignal(false);
  const toggle = (id: string) => {
    const next = new Set(chosen());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChosen(next);
  };
  return (
    <Dialog.Root open>
      <Dialog.Portal>
        <Dialog.Overlay class="join-server-backdrop" data-motion="open">
          <Dialog.Content as="section" class="join-server-dialog t-modal is-open bridged-join">
            <div class="join-server-content bridged-join-content">
              <header class="join-server-header bridged-join-header">
                <ServerStack servers={[SERVERS.personal, SERVERS.contabo]} size="md" />
                <Dialog.Title as="h2" class="bridged-join-title">
                  Join #launch
                </Dialog.Title>
                <Dialog.Description as="p" class="bridged-join-description">
                  Steven invited you from Personal VPS. The channel is shared through Launch room: 2 servers, 7 members.
                </Dialog.Description>
              </header>

              <div class="bridged-join-section">
                <Heading as="h3" size="sm">
                  Add the channel to
                </Heading>
                <RadioGroup.Root
                  class="settings-mobile-route-choice"
                  aria-label="Add the channel to"
                  value={target()}
                  onChange={(value) => setTarget(value)}
                >
                  <For each={[SERVERS.resorsi, SERVERS.mac]}>
                    {(option) => (
                      <RadioGroup.Item class="settings-mobile-route-option" value={option.id}>
                        <RadioGroup.ItemInput />
                        <RadioGroup.ItemControl class="settings-mobile-route-card bridged-join-server">
                          <span class="settings-mobile-route-dot" aria-hidden="true" />
                          <span class="bridged-server-mark bridged-server-mark-md" aria-hidden="true">
                            <ServerMark server={option} />
                          </span>
                          <span class="settings-mobile-route-text">
                            <RadioGroup.ItemLabel class="settings-mobile-route-name">
                              {option.name}
                            </RadioGroup.ItemLabel>
                            <RadioGroup.ItemDescription class="settings-mobile-route-hint">
                              {option.id === SERVERS.mac.id
                                ? "Only while this Mac is on"
                                : "Always on · your team sees the channel"}
                            </RadioGroup.ItemDescription>
                          </span>
                        </RadioGroup.ItemControl>
                      </RadioGroup.Item>
                    )}
                  </For>
                </RadioGroup.Root>
              </div>

              <div class="bridged-join-section">
                <Heading as="h3" size="sm">
                  Agents that join
                </Heading>
                <ItemGroup class="channel-member-list">
                  <For each={props.agents}>
                    {(agent) => (
                      <div class="bridged-join-agent">
                        <ChannelMemberRow
                          agent={agent}
                          fallbackName={agent.name}
                          description={chosen().has(agent.id) ? "Reads and replies in #launch" : "Stays out"}
                          leading={
                            <Checkbox
                              checked={chosen().has(agent.id)}
                              onChange={() => toggle(agent.id)}
                              aria-label={agent.name}
                            />
                          }
                        />
                      </div>
                    )}
                  </For>
                </ItemGroup>
                <Text tone="muted" variant="body-sm">
                  People on the other servers see what these agents write in the channel. They do not see your other
                  chats or files.
                </Text>
              </div>

              <footer class="join-server-actions bridged-join-actions">
                <Button variant="default" fullWidth onClick={() => setJoined(true)}>
                  {joined() ? "Joined" : `Join with ${chosen().size} agents`}
                </Button>
                <Button variant="ghost">Not now</Button>
              </footer>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
