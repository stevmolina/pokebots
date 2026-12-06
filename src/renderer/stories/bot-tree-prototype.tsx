/**
 * Tree options for the bot list, inside the real desktop app.
 * Each option keeps one grid: face, a dot column, the name, the time.
 * Session titles start where the bot name starts. Dots share one vertical line.
 */

import type { AvatarHue } from "@pokebots/contracts/ipc";
import { AgentAvatar } from "@pokebots/ui/features/agents/AgentAvatar";
import { Portal } from "@solidjs/web";
import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import { createAppDom, PrototypeApp } from "./prototype-support";
import "./bot-tree-prototype.css";

/** How many sessions stay visible before "N more". */
const VISIBLE_SESSIONS = 3;

export type TreeLook = "spine" | "quiet" | "one";

type Dot = "unread" | "running" | "quiet";
type Group = "Today" | "Yesterday" | "Earlier";

interface Session {
  id: string;
  title: string;
  time: string;
  dot: Dot;
}

interface Bot {
  id: string;
  name: string;
  seed: string;
  hue: AvatarHue;
  time: string;
  group: Group;
  dot: Dot | "none";
  sessions: readonly Session[];
}

const GROUPS: readonly Group[] = ["Today", "Yesterday", "Earlier"];

/** Bots from the Personal VPS, with the sessions each one actually works on. */
const BOTS: readonly Bot[] = [
  {
    id: "chief",
    name: "Chief",
    seed: "chief",
    hue: 245,
    time: "9:41",
    group: "Today",
    dot: "unread",
    sessions: [
      { id: "chief-deadlines", title: "Deadlines", time: "9:41", dot: "unread" },
      { id: "chief-friday", title: "Friday notes", time: "9:20", dot: "quiet" },
      { id: "chief-block", title: "Block list", time: "8:10", dot: "quiet" },
      { id: "chief-follow", title: "Follow-ups", time: "7:55", dot: "quiet" },
    ],
  },
  {
    id: "content",
    name: "Content",
    seed: "content",
    hue: 320,
    time: "9:12",
    group: "Today",
    dot: "unread",
    sessions: [
      { id: "content-x", title: "X draft", time: "9:12", dot: "unread" },
      { id: "content-li", title: "LinkedIn post", time: "8:40", dot: "quiet" },
    ],
  },
  {
    id: "rooms",
    name: "Rooms",
    seed: "rooms",
    hue: 185,
    time: "8:55",
    group: "Today",
    dot: "running",
    sessions: [
      { id: "rooms-memory", title: "Room memory", time: "8:55", dot: "running" },
      { id: "rooms-board", title: "Task board", time: "8:31", dot: "quiet" },
      { id: "rooms-who", title: "Who is here", time: "8:02", dot: "quiet" },
      { id: "rooms-demo", title: "Demo room", time: "7:40", dot: "quiet" },
    ],
  },
  {
    id: "ideas",
    name: "Ideas",
    seed: "ideas",
    hue: 55,
    time: "8:02",
    group: "Today",
    dot: "none",
    sessions: [
      { id: "ideas-weak", title: "Weak ideas", time: "8:02", dot: "quiet" },
      { id: "ideas-next", title: "Next product", time: "7:15", dot: "quiet" },
    ],
  },
  {
    id: "brain",
    name: "Second Brain",
    seed: "second-brain",
    hue: 150,
    time: "Tue",
    group: "Yesterday",
    dot: "unread",
    sessions: [
      { id: "brain-search", title: "Brain search", time: "Tue", dot: "unread" },
      { id: "brain-decision", title: "Write the decision", time: "Tue", dot: "quiet" },
      { id: "brain-files", title: "Client files", time: "Tue", dot: "quiet" },
    ],
  },
  {
    id: "sessions",
    name: "Sessions",
    seed: "sessions",
    hue: 215,
    time: "Tue",
    group: "Yesterday",
    dot: "none",
    sessions: [
      { id: "sessions-index", title: "Chat index", time: "Tue", dot: "quiet" },
      { id: "sessions-share", title: "Share a chat", time: "Tue", dot: "quiet" },
    ],
  },
  {
    id: "computer",
    name: "Agent Computer",
    seed: "agent-computer",
    hue: 280,
    time: "Tue",
    group: "Yesterday",
    dot: "none",
    sessions: [
      { id: "computer-cloud", title: "Cloud computer", time: "Tue", dot: "quiet" },
      { id: "computer-shot", title: "Screenshot", time: "Tue", dot: "quiet" },
    ],
  },
  {
    id: "meet",
    name: "Meet",
    seed: "meet",
    hue: 30,
    time: "Tue",
    group: "Yesterday",
    dot: "none",
    sessions: [
      { id: "meet-cal", title: "Calendar watch", time: "Tue", dot: "quiet" },
      { id: "meet-voice", title: "Voice reply", time: "Tue", dot: "quiet" },
    ],
  },
  {
    id: "headroom",
    name: "Headroom",
    seed: "headroom",
    hue: 100,
    time: "Tue",
    group: "Yesterday",
    dot: "none",
    sessions: [{ id: "headroom-limits", title: "Limits", time: "Tue", dot: "quiet" }],
  },
  {
    id: "lab",
    name: "Resorsi Lab",
    seed: "resorsi-lab",
    hue: 0,
    time: "Fri",
    group: "Earlier",
    dot: "none",
    sessions: [{ id: "lab-tool", title: "Internal tool", time: "Fri", dot: "quiet" }],
  },
  {
    id: "company",
    name: "Company Brain",
    seed: "company-brain",
    hue: 245,
    time: "Thu",
    group: "Earlier",
    dot: "none",
    sessions: [{ id: "company-demo", title: "Bank demo", time: "Thu", dot: "quiet" }],
  },
  {
    id: "package",
    name: "Package",
    seed: "package",
    hue: 320,
    time: "Wed",
    group: "Earlier",
    dot: "none",
    sessions: [{ id: "package-draft", title: "Proposal draft", time: "Wed", dot: "quiet" }],
  },
];

function sessionsOpen(look: TreeLook, bot: Bot, openId: string): boolean {
  if (look === "one") return bot.id === openId;
  if (look === "quiet") return bot.dot !== "none";
  return bot.sessions.length > 0;
}

function TreeList(props: { look: TreeLook }) {
  const [openId, setOpenId] = createSignal(props.look === "one" ? "rooms" : "chief");
  const [current, setCurrent] = createSignal("chief-deadlines");
  const [expanded, setExpanded] = createSignal<ReadonlySet<string>>(new Set());

  const visible = (bot: Bot) => {
    const all = expanded().has(bot.id);
    return all ? bot.sessions : bot.sessions.slice(0, VISIBLE_SESSIONS);
  };
  const hidden = (bot: Bot) => Math.max(0, bot.sessions.length - VISIBLE_SESSIONS);

  return (
    <div class="bt-list" data-look={props.look}>
      <For each={GROUPS}>
        {(group) => (
          <section class="bt-group">
            <div class="bt-grid bt-label-row">
              <h2 class="bt-label">{group}</h2>
            </div>
            <For each={BOTS.filter((bot) => bot.group === group)}>
              {(bot) => {
                const open = () => sessionsOpen(props.look, bot, openId());
                return (
                  <div class="bt-bot" data-open={open() ? "" : undefined}>
                    <button
                      type="button"
                      class="bt-grid bt-row"
                      aria-current={openId() === bot.id && !current() ? "page" : undefined}
                      onClick={() => {
                        setOpenId(bot.id);
                        setCurrent("");
                      }}
                    >
                      <span class="bt-face">
                        <AgentAvatar
                          seed={bot.seed}
                          hue={bot.hue}
                          mood={bot.dot === "running" ? "working" : "idle"}
                          motion="idle"
                          eyeScale={1.35}
                        />
                      </span>
                      <span class="bt-dot-cell">
                        <Show when={bot.dot !== "none"}>
                          <span class="bt-dot" data-dot={bot.dot} />
                        </Show>
                      </span>
                      <span class="bt-name" data-unread={bot.dot === "unread" ? "" : undefined}>
                        {bot.name}
                      </span>
                      <span class="bt-time">{bot.time}</span>
                    </button>
                    <Show when={open()}>
                      <div class="bt-branch">
                        <For each={visible(bot)}>
                          {(session) => (
                            <button
                              type="button"
                              class="bt-grid bt-row bt-session"
                              aria-current={current() === session.id ? "page" : undefined}
                              onClick={() => {
                                setOpenId(bot.id);
                                setCurrent(session.id);
                              }}
                            >
                              <span class="bt-face" />
                              <span class="bt-dot-cell">
                                <span class="bt-dot" data-dot={session.dot} />
                              </span>
                              <span class="bt-name">{session.title}</span>
                              <span class="bt-time">{session.time}</span>
                            </button>
                          )}
                        </For>
                        <Show when={!expanded().has(bot.id) && hidden(bot) > 0}>
                          <button
                            type="button"
                            class="bt-grid bt-row bt-more"
                            onClick={() => setExpanded((currentSet) => new Set([...currentSet, bot.id]))}
                          >
                            <span class="bt-face" />
                            <span class="bt-dot-cell">
                              <span class="bt-dot" data-dot="quiet" />
                            </span>
                            <span class="bt-more-label">{hidden(bot)} more</span>
                          </button>
                        </Show>
                      </div>
                    </Show>
                  </div>
                );
              }}
            </For>
          </section>
        )}
      </For>
    </div>
  );
}

/** Keeps the preview on the light palette. The server itself is dark, and Storybook would follow it. */
function keepLight(): () => void {
  const root = document.documentElement;
  const force = () => {
    if (root.dataset.openbotColorScheme !== "light") root.dataset.openbotColorScheme = "light";
  };
  force();
  const observer = new MutationObserver(force);
  observer.observe(root, { attributes: true, attributeFilter: ["data-openbot-color-scheme"] });
  return () => observer.disconnect();
}

export function BotTreePrototype(props: { look: TreeLook }) {
  const app = createAppDom();
  const [list, setList] = createSignal<HTMLElement | null>(null);

  onSettled(keepLight);

  createEffect(
    () => app.dom.root,
    (root) => {
      if (!root) return;
      const sync = () => setList(root.querySelector("nav.sidebar-chat-list"));
      sync();
      const observer = new MutationObserver(sync);
      observer.observe(root, { subtree: true, childList: true });
      return () => observer.disconnect();
    },
  );

  return (
    <div class="bt-shell" data-bt="" ref={app.attach}>
      <PrototypeApp
        setup={(mock) => {
          void mock.api.setAppAppearancePreference({ appearance: "light" });
        }}
      />
      <Show when={list()} keyed>
        {(element) => (
          <Portal mount={element}>
            <div class="bt-slot">
              <TreeList look={props.look} />
            </div>
          </Portal>
        )}
      </Show>
    </div>
  );
}
