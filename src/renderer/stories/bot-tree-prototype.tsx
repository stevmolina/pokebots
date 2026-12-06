/**
 * The original B tree, inside the real desktop app.
 * One row per bot. Sessions sit under a quiet line. Unread is one dot before the time.
 */

import type { AvatarHue } from "@pokebots/contracts/ipc";
import { Button, ChevronRight, LoaderCircle } from "@pokebots/ui";
import { AgentAvatar } from "@pokebots/ui/features/agents/AgentAvatar";
import { Portal } from "@solidjs/web";
import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import { createAppDom, PrototypeApp } from "./prototype-support";
import "./bot-tree-prototype.css";

/** How many sessions stay visible before "Show N more". */
const VISIBLE_SESSIONS = 3;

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

function startsOpen(bot: Bot): boolean {
  return bot.dot === "unread" || bot.dot === "running";
}

function TreeList() {
  const [expanded, setExpanded] = createSignal<Record<string, boolean>>(
    Object.fromEntries(BOTS.map((bot) => [bot.id, startsOpen(bot)])),
  );
  const [showAll, setShowAll] = createSignal<Record<string, boolean>>({});
  const [current, setCurrent] = createSignal("chief-deadlines");

  return (
    <nav class="bot-tree-nav" aria-label="Bots and sessions">
      <For each={GROUPS}>
        {(group) => (
          <section class="bot-tree-group">
            <div class="bot-tree-date-label">{group}</div>
            <ul class="bot-tree-list">
              <For each={BOTS.filter((bot) => bot.group === group)}>
                {(bot) => {
                  const isOpen = () => Boolean(expanded()[bot.id]);
                  const isUnread = () => bot.dot === "unread";
                  const hasRunning = bot.dot === "running";
                  const showingAll = () => Boolean(showAll()[bot.id]);
                  const visible = () => (showingAll() ? bot.sessions : bot.sessions.slice(0, VISIBLE_SESSIONS));
                  const hidden = () => Math.max(0, bot.sessions.length - VISIBLE_SESSIONS);
                  const botSelected = () => current() === bot.id;

                  return (
                    <li class="bot-tree-item">
                      <div
                        class="bot-tree-row"
                        data-selected={botSelected() ? "" : undefined}
                        data-unread={isUnread() ? "" : undefined}
                      >
                        <Button
                          variant="ghost"
                          type="button"
                          class="bot-tree-chevron"
                          aria-expanded={isOpen() ? "true" : "false"}
                          aria-controls={`bot-tree-sessions-${bot.id}`}
                          aria-label={isOpen() ? `Collapse ${bot.name} sessions` : `Expand ${bot.name} sessions`}
                          onClick={() => setExpanded((prev) => ({ ...prev, [bot.id]: !prev[bot.id] }))}
                        >
                          <ChevronRight class="bot-tree-chevron-icon" aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          type="button"
                          class="bot-tree-bot"
                          aria-current={botSelected() ? "page" : undefined}
                          onClick={() => setCurrent(bot.id)}
                        >
                          <span class="bot-tree-avatar">
                            <AgentAvatar
                              seed={bot.seed}
                              hue={bot.hue}
                              mood={hasRunning ? "working" : "idle"}
                              motion="idle"
                              eyeScale={1.15}
                            />
                          </span>
                          <span class="bot-tree-name">{bot.name}</span>
                          <span class="bot-tree-dot-slot">
                            <Show when={isUnread()}>
                              <span class="bot-tree-unread-dot" />
                              <span class="bt-sr">unread</span>
                            </Show>
                          </span>
                          <span class="bot-tree-time">{bot.time}</span>
                        </Button>
                      </div>
                      <Show when={isOpen()}>
                        <ul
                          id={`bot-tree-sessions-${bot.id}`}
                          class="bot-tree-sessions"
                          aria-label={`${bot.name} sessions`}
                        >
                          <For each={visible()}>
                            {(session) => (
                              <li class="bot-tree-session-item">
                                <Button
                                  variant="ghost"
                                  type="button"
                                  class="bot-tree-session"
                                  data-selected={current() === session.id ? "" : undefined}
                                  data-running={session.dot === "running" ? "" : undefined}
                                  aria-current={current() === session.id ? "page" : undefined}
                                  onClick={() => setCurrent(session.id)}
                                >
                                  <Show when={session.dot === "running"}>
                                    <LoaderCircle class="bot-tree-spinner" aria-hidden="true" />
                                    <span class="bt-sr">Running</span>
                                  </Show>
                                  <span class="bot-tree-session-title">{session.title}</span>
                                  <span class="bot-tree-session-time">{session.time}</span>
                                </Button>
                              </li>
                            )}
                          </For>
                          <Show when={!showingAll() && hidden() > 0}>
                            <li class="bot-tree-more-item">
                              <Button
                                variant="ghost"
                                type="button"
                                class="bot-tree-more"
                                onClick={() => setShowAll((prev) => ({ ...prev, [bot.id]: true }))}
                              >
                                {`Show ${hidden()} more`}
                              </Button>
                            </li>
                          </Show>
                          <Show when={showingAll() && bot.sessions.length > VISIBLE_SESSIONS}>
                            <li class="bot-tree-more-item">
                              <Button
                                variant="ghost"
                                type="button"
                                class="bot-tree-more"
                                onClick={() => setShowAll((prev) => ({ ...prev, [bot.id]: false }))}
                              >
                                Show less
                              </Button>
                            </li>
                          </Show>
                        </ul>
                      </Show>
                    </li>
                  );
                }}
              </For>
            </ul>
          </section>
        )}
      </For>
    </nav>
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

export function BotTreePrototype() {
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
              <TreeList />
            </div>
          </Portal>
        )}
      </Show>
    </div>
  );
}
