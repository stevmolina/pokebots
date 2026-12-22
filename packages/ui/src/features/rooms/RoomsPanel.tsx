import { avatarHeadColor } from "@pokebots/brand/bloub-avatar";
import type {
  RoomMemory,
  RoomMessage,
  RoomSummary,
  RoomsPort,
  RoomsRequest,
  RoomsResult,
} from "@pokebots/contracts/rooms";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createStore, For, onCleanup, onSettled, Show } from "solid-js";
import { Button, IconButton } from "../../button";
import { Input, Textarea } from "../../form";
import {
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronRight,
  Info,
  Link2,
  MessageCircle,
  MessageSquareReply,
  Plus,
  UserRound,
} from "../../icons";
import { useText } from "../../text";
import "./rooms.css";

export interface RoomsPageChats {
  /** The chat of this room on this server. */
  channelOf: (roomId: string) => string | undefined;
  openChat: (channelId: string) => void;
  openWithBots: (roomId: string, name: string) => void;
}

/** The same Rooms view for desktop and web. The consumer supplies the host transport. */
export function RoomsPanel(props: {
  request: RoomsPort;
  onConnect: () => void;
  accountControls?: JSX.Element;
  /** On a server with shared rooms: a room that is open here has a chat, and that chat is its one composer. */
  chats?: RoomsPageChats | undefined;
}) {
  const { t, format, errorMessage } = useText();
  const [state, setState] = createStore<{
    query: string;
    showAccount: boolean;
    showDetails: boolean;
    copiedInvite: boolean;
    reading: boolean;
    pollVersion: number;
    connected: boolean;
    loaded: boolean;
    busy: boolean;
    error: string;
    rooms: readonly RoomSummary[];
    room: RoomSummary | null;
    messages: readonly RoomMessage[];
    detail: RoomsResult;
    memory: RoomMemory;
    body: string;
    thread: number | undefined;
    name: string;
    notice: string;
    invite: string;
    task: string;
    reason: string;
    tab: "messages" | "memory" | "tasks";
    form: "create" | "join" | null;
  }>({
    query: "",
    showAccount: false,
    showDetails: false,
    copiedInvite: false,
    reading: false,
    pollVersion: 0,
    connected: false,
    loaded: false,
    busy: false,
    error: "",
    rooms: [],
    room: null,
    messages: [],
    detail: { connected: false },
    memory: { version: 0, about: "", decided: "", open: "" },
    body: "",
    thread: undefined,
    name: "",
    notice: "",
    invite: "",
    task: "",
    reason: "",
    tab: "messages",
    form: null,
  });
  const filtered = createMemo(() => {
    const query = state.query.trim().toLowerCase();
    return query ? state.rooms.filter((item) => item.name.toLowerCase().includes(query)) : state.rooms;
  });
  let log: HTMLDivElement | undefined;
  let composer: HTMLTextAreaElement | undefined;
  let follow = true;
  let disposed = false;
  let generation = 0;
  onCleanup(() => {
    disposed = true;
    generation++;
  });
  async function call(input: RoomsRequest) {
    const result = await props.request(input);
    if (!disposed)
      setState((draft) => {
        draft.connected = result.connected;
      });
    return result;
  }
  async function list() {
    const result = await call({ kind: "list" });
    if (!disposed)
      setState((draft) => {
        Object.assign(draft, { rooms: result.rooms ?? [], loaded: true });
      });
  }
  async function action(run: () => Promise<void>) {
    if (state.busy) return;
    setState((draft) => {
      Object.assign(draft, { busy: true, error: "" });
    });
    try {
      await run();
    } catch (error) {
      if (!disposed)
        setState((draft) => {
          draft.error = errorMessage(error, t("rooms.error"));
        });
    } finally {
      if (!disposed)
        setState((draft) => {
          draft.busy = false;
        });
    }
  }
  async function detail(roomId: string) {
    const result = await call({ kind: "detail", roomId });
    if (disposed || state.room?.id !== roomId) return;
    setState((draft) => {
      Object.assign(draft, {
        detail: result,
        memory: result.memory ?? { version: 0, about: "", decided: "", open: "" },
      });
    });
    const room = result.room;
    if (room)
      setState((draft) => {
        draft.room = room;
      });
  }
  async function open(room: RoomSummary) {
    follow = true;
    setState((draft) => {
      draft.pollVersion++;
      Object.assign(draft, {
        room,
        messages: [],
        reading: true,
        thread: undefined,
        tab: "messages",
        body: "",
        error: "",
        showDetails: false,
        copiedInvite: false,
        detail: { connected: true },
        task: "",
        reason: "",
        form: null,
        showAccount: false,
      });
    });
    await detail(room.id);
  }
  function merge(messages: readonly RoomMessage[]) {
    setState((draft) => {
      draft.messages = ((old) =>
        [...new Map([...old, ...messages].map((item) => [item.id, item])).values()].sort((a, b) => a.id - b.id))(
        draft.messages,
      );
    });
  }
  function selectThread(thread: number | undefined) {
    follow = true;
    setState((draft) => {
      if (draft.thread !== thread) {
        draft.thread = thread;
        draft.messages = [];
        draft.reading = true;
      }
    });
    onSettled(() => composer?.focus());
  }
  createEffect(
    () => [state.messages.at(-1)?.id, state.tab] as const,
    ([, tab]) => {
      if (follow && tab === "messages" && log) log.scrollTop = log.scrollHeight;
    },
  );
  // One long poll per visible room. A switch or unmount discards its pending reply.
  createEffect(
    () => [state.room?.id, state.thread, state.pollVersion] as const,
    ([roomId, thread]) => {
      const version = ++generation;
      if (!roomId) return;
      const id = roomId;
      let cursor = 0;
      let stopped = false;

      async function listen() {
        try {
          const first = await call({ kind: "read", roomId: id, since: 0, ...(thread === undefined ? {} : { thread }) });
          if (stopped || disposed || version !== generation) return;
          setState((draft) => {
            draft.messages = first.messages ?? [];
            draft.reading = false;
          });
          for (const message of first.messages ?? []) cursor = Math.max(cursor, message.id);
          while (!stopped && !disposed && version === generation) {
            const next = await call({ kind: "wait", roomId: id, since: cursor });
            if (stopped || disposed || version !== generation || !next.connected) return;
            const all = next.messages ?? [];
            for (const message of all) cursor = Math.max(cursor, message.id);
            merge(
              thread === undefined ? all : all.filter((message) => message.thread === thread || message.id === thread),
            );
            const room = next.room;
            if (room)
              setState((draft) => {
                draft.room = room;
              });
          }
        } catch (error) {
          if (!stopped && !disposed)
            setState((draft) => {
              draft.error = errorMessage(error, t("rooms.error"));
            });
        }
      }
      void listen();
      return () => {
        stopped = true;
      };
    },
  );
  onSettled(() => void action(list));
  createEffect(
    () => state.copiedInvite,
    (copied) => {
      if (!copied) return;
      const handle = window.setTimeout(
        () =>
          setState((draft) => {
            draft.copiedInvite = false;
          }),
        2000,
      );
      return () => window.clearTimeout(handle);
    },
  );
  const mutate = (input: RoomsRequest) =>
    action(async () => {
      await call(input);
      const roomId = state.room?.id;
      if (roomId) await detail(roomId);
    });
  function back() {
    generation++;
    setState((draft) => {
      draft.room = null;
      draft.thread = undefined;
    });
    void action(list);
  }
  return (
    <section
      class="rooms-panel"
      aria-label={t("rooms.title")}
      data-room-open={state.room && state.connected ? "true" : "false"}
    >
      <Show when={!state.room || !state.connected}>
        <header class="rooms-header">
          <div class="rooms-actions">
            <h1>{t("rooms.title")}</h1>
            <Show when={props.accountControls}>
              <IconButton
                variant="ghost"
                label={t("common.integrationProfile")}
                disabled={!state.connected}
                aria-expanded={state.showAccount || !state.connected ? "true" : "false"}
                onClick={() =>
                  setState((draft) => {
                    draft.showAccount = !draft.showAccount;
                  })
                }
              >
                <UserRound aria-hidden="true" />
              </IconButton>
            </Show>
          </div>
          <Show when={state.connected && !state.form}>
            <div class="rooms-actions">
              <Button
                variant="ghost"
                onClick={() =>
                  setState((draft) => {
                    draft.form = "join";
                  })
                }
              >
                <Link2 aria-hidden="true" />
                {t("rooms.join")}
              </Button>
              <Button
                onClick={() =>
                  setState((draft) => {
                    draft.form = "create";
                  })
                }
              >
                <Plus aria-hidden="true" />
                {t("rooms.create")}
              </Button>
            </div>
          </Show>
        </header>
        <Show when={state.connected && !state.form}>
          <p class="rooms-summary">{t("rooms.summary")}</p>
        </Show>
        <Show when={props.accountControls} fallback={<p class="rooms-muted rooms-account">{t("rooms.hostAccount")}</p>}>
          <Show when={state.showAccount || (!state.connected && (state.loaded || state.error))}>
            <div class="rooms-actions rooms-account">{props.accountControls}</div>
          </Show>
        </Show>
        <Show when={!state.loaded && !state.error}>
          <p role="status">{t("common.loading")}</p>
        </Show>
      </Show>
      <Show when={state.error}>
        <p role="alert">{state.error}</p>
        <Button
          onClick={() =>
            void action(async () => {
              if (state.room) {
                setState((draft) => {
                  draft.pollVersion++;
                });
                await detail(state.room.id);
              } else await list();
            })
          }
        >
          {t("rooms.retry")}
        </Button>
      </Show>
      <Show when={state.loaded && !state.connected}>
        <p>{t("rooms.connect")}</p>
        <Button onClick={() => props.onConnect()}>{t("rooms.signIn")}</Button>
      </Show>
      <Show when={state.connected}>
        <Show when={state.form && !state.room}>
          <form
            class="rooms-form"
            onSubmit={(event) => {
              event.preventDefault();
              void action(async () => {
                const result = await call(
                  state.form === "create"
                    ? { kind: "create", name: state.name, notice: state.notice }
                    : { kind: "join", invite: state.invite },
                );
                if (!result.connected) return;
                setState((draft) => {
                  Object.assign(draft, { form: null, name: "", notice: "", invite: "", query: "" });
                });
                await list();
                if (result.room) await open(result.room);
              });
            }}
          >
            <h2>{t(state.form === "create" ? "rooms.create" : "rooms.join")}</h2>
            <Show
              when={state.form === "create"}
              fallback={
                <label>
                  {t("rooms.link")}
                  <Input
                    required
                    value={state.invite}
                    onInput={(event) =>
                      setState((draft) => {
                        draft.invite = event.currentTarget.value;
                      })
                    }
                  />
                </label>
              }
            >
              <label>
                {t("rooms.name")}
                <Input
                  required
                  maxlength={100}
                  value={state.name}
                  onInput={(event) =>
                    setState((draft) => {
                      draft.name = event.currentTarget.value;
                    })
                  }
                />
              </label>
              <label>
                {t("rooms.notice")}
                <Textarea
                  maxlength={2000}
                  value={state.notice}
                  onInput={(event) =>
                    setState((draft) => {
                      draft.notice = event.currentTarget.value;
                    })
                  }
                />
              </label>
            </Show>
            <div class="rooms-actions">
              <Button
                type="submit"
                disabled={state.busy || !(state.form === "create" ? state.name.trim() : state.invite.trim())}
              >
                {t(state.form === "create" ? "rooms.create" : "rooms.join")}
              </Button>
              <Button
                type="button"
                disabled={state.busy}
                variant="ghost"
                onClick={() =>
                  setState((draft) => {
                    draft.form = null;
                  })
                }
              >
                {t("common.cancel")}
              </Button>
            </div>
          </form>
        </Show>
        <div class="rooms-layout">
          <Show when={!state.form}>
            <div class="rooms-list">
              <Show when={state.room}>
                <Button class="rooms-back" variant="ghost" disabled={state.busy} onClick={back}>
                  <ArrowLeft aria-hidden="true" />
                  {t("rooms.back")}
                </Button>
              </Show>
              <Show when={state.rooms.length > 6 || state.query}>
                <Input
                  type="search"
                  aria-label={t("common.search")}
                  placeholder={t("common.search")}
                  value={state.query}
                  onInput={(event) =>
                    setState((draft) => {
                      draft.query = event.currentTarget.value;
                    })
                  }
                />
              </Show>
              <Show when={filtered().length === 0}>
                <div class="rooms-empty">
                  <MessageCircle aria-hidden="true" />
                  <p>{t(state.query ? "common.noMatches" : "rooms.empty")}</p>
                </div>
              </Show>
              <For each={filtered()}>
                {(room) => (
                  <Button
                    variant="ghost"
                    class="rooms-list-row"
                    disabled={state.busy}
                    aria-current={state.room?.id === room.id ? "true" : undefined}
                    onClick={() => {
                      const channelId = props.chats?.channelOf(room.id);
                      if (channelId) props.chats?.openChat(channelId);
                      else if (state.room?.id !== room.id) void action(() => open(room));
                    }}
                  >
                    <span
                      class="rooms-initial"
                      aria-hidden="true"
                      style={{ "--room-color": avatarHeadColor(room.id, null) }}
                    >
                      {Array.from(room.name.trim())[0]?.toUpperCase()}
                    </span>
                    <span class="rooms-row-copy">
                      <strong>{room.name}</strong>
                      <Show when={room.paused || room.needs_you || room.notice}>
                        <small>
                          {room.paused
                            ? t("rooms.paused")
                            : room.needs_you
                              ? `${t("rooms.needsYou")} ${format.number(room.needs_you)}`
                              : room.notice}
                        </small>
                      </Show>
                    </span>
                    <Show
                      when={room.unread && state.room?.id !== room.id}
                      fallback={<ChevronRight class="rooms-next" aria-hidden="true" />}
                    >
                      <span class="rooms-unread">{format.number(room.unread ?? 0)}</span>
                    </Show>
                  </Button>
                )}
              </For>
            </div>
          </Show>
          <Show when={state.room}>
            {(room) => (
              <div class="rooms-conversation">
                <header class="rooms-header">
                  <IconButton
                    class="rooms-back-compact"
                    label={t("rooms.back")}
                    variant="ghost"
                    disabled={state.busy}
                    onClick={back}
                  >
                    <ArrowLeft aria-hidden="true" />
                  </IconButton>
                  <h1 title={room().name}>{room().name}</h1>
                  <Show when={props.chats}>
                    {(chats) => (
                      <Button
                        variant="secondary"
                        disabled={state.busy}
                        onClick={() => {
                          const channelId = chats().channelOf(room().id);
                          if (channelId) chats().openChat(channelId);
                          else chats().openWithBots(room().id, room().name);
                        }}
                      >
                        {t(chats().channelOf(room().id) ? "common.open" : "sharedRooms.openWithBots")}
                      </Button>
                    )}
                  </Show>
                  <Show when={room().role === "owner"}>
                    <Button
                      class="rooms-invite"
                      title={t(state.copiedInvite ? "common.copied" : "rooms.invite")}
                      variant="secondary"
                      disabled={state.busy}
                      onClick={() =>
                        void action(async () => {
                          setState((draft) => {
                            draft.copiedInvite = false;
                          });
                          const result = await call({ kind: "invite", roomId: room().id });
                          if (!result.invite) return;
                          await navigator.clipboard.writeText(result.invite);
                          if (!disposed)
                            setState((draft) => {
                              draft.copiedInvite = true;
                            });
                        })
                      }
                    >
                      <Show when={state.copiedInvite} fallback={<Link2 aria-hidden="true" />}>
                        <Check aria-hidden="true" />
                      </Show>
                      <span aria-live="polite">{t(state.copiedInvite ? "common.copied" : "rooms.invite")}</span>
                    </Button>
                  </Show>
                  <Show when={room().notice || state.detail.agents?.length}>
                    <IconButton
                      label={t("rooms.details")}
                      variant="ghost"
                      aria-expanded={state.showDetails ? "true" : "false"}
                      onClick={() =>
                        setState((draft) => {
                          draft.showDetails = !draft.showDetails;
                        })
                      }
                    >
                      <Info aria-hidden="true" />
                    </IconButton>
                  </Show>
                </header>
                <Show when={room().paused}>
                  <div class="rooms-actions" role="status">
                    <p>{t("rooms.paused")}</p>
                    <Show when={room().role === "owner"}>
                      <Button disabled={state.busy} onClick={() => void mutate({ kind: "resume", roomId: room().id })}>
                        {t("rooms.resume")}
                      </Button>
                    </Show>
                  </div>
                </Show>
                <nav class="rooms-actions" aria-label={t("rooms.title")}>
                  <For each={["messages", "memory", "tasks"] as const}>
                    {(tab) => (
                      <Button
                        variant={state.tab === tab ? "secondary" : "ghost"}
                        aria-pressed={state.tab === tab ? "true" : "false"}
                        onClick={() => {
                          setState((draft) => {
                            draft.tab = tab;
                          });
                          if (tab !== "messages") void action(() => detail(room().id));
                        }}
                      >
                        {t(tab === "messages" ? "rooms.messages" : tab === "memory" ? "rooms.memory" : "rooms.tasks")}
                      </Button>
                    )}
                  </For>
                </nav>
                <Show when={state.showDetails}>
                  <div class="rooms-muted rooms-details">
                    <Show when={room().notice}>
                      <p>{room().notice}</p>
                    </Show>
                    <For each={state.detail.agents}>
                      {(agent) => (
                        <p>
                          {agent.label} ·{" "}
                          {agent.status === "working"
                            ? t("rooms.working")
                            : agent.status === "needs_you"
                              ? t("rooms.needsYou")
                              : agent.status === "done"
                                ? t("rooms.done")
                                : ""}{" "}
                          {agent.status_note}
                        </p>
                      )}
                    </For>
                  </div>
                </Show>
                <Show when={state.tab === "messages"}>
                  <Show when={state.thread !== undefined}>
                    <Button class="rooms-back" variant="ghost" onClick={() => selectThread(undefined)}>
                      <ArrowLeft aria-hidden="true" />
                      {t("rooms.all")}
                    </Button>
                  </Show>
                  <div
                    class="rooms-messages"
                    role="log"
                    aria-label={t("rooms.messages")}
                    ref={log}
                    onScroll={(event) => {
                      const node = event.currentTarget;
                      follow = node.scrollHeight - node.scrollTop - node.clientHeight < 48;
                    }}
                  >
                    <Show when={!state.error && !state.messages.length}>
                      <div class="rooms-empty">
                        <MessageCircle aria-hidden="true" />
                        <p>{t(state.reading ? "common.loading" : "rooms.firstMessage")}</p>
                      </div>
                    </Show>
                    <For each={state.messages}>
                      {(message) => (
                        <article>
                          <span
                            class="rooms-initial"
                            aria-hidden="true"
                            style={{ "--room-color": avatarHeadColor(message.author, null) }}
                          >
                            {Array.from(message.author.trim())[0]?.toUpperCase()}
                          </span>
                          <div class="rooms-message">
                            <div class="rooms-message-meta">
                              <strong>{message.author}</strong>
                              <time>
                                {message.at && Number.isFinite(Date.parse(message.at))
                                  ? format.date(new Date(message.at), { timeStyle: "short" })
                                  : ""}
                              </time>
                              <IconButton
                                label={t("rooms.reply")}
                                size="icon-xs"
                                variant="ghost"
                                onClick={() => selectThread(message.thread ?? message.id)}
                              >
                                <MessageSquareReply aria-hidden="true" />
                              </IconButton>
                            </div>
                            <p>{message.body}</p>
                            <Show when={message.mentions.some((mention) => !message.body.includes(`@${mention}`))}>
                              <small>
                                {message.mentions
                                  .filter((mention) => !message.body.includes(`@${mention}`))
                                  .map((mention) => `@${mention}`)
                                  .join(" ")}
                              </small>
                            </Show>
                          </div>
                        </article>
                      )}
                    </For>
                  </div>
                  <form
                    class="rooms-composer"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void action(async () => {
                        const body = state.body;
                        const result = await call({
                          kind: "send",
                          roomId: room().id,
                          body,
                          ...(state.thread === undefined ? {} : { thread: state.thread }),
                        });
                        if (!result.connected || disposed) return;
                        follow = true;
                        setState((draft) => {
                          if (draft.body === body) draft.body = "";
                        });
                        composer?.focus();
                      });
                    }}
                  >
                    <Textarea
                      ref={composer}
                      aria-label={t("rooms.message")}
                      placeholder={t("rooms.message")}
                      required
                      rows={1}
                      maxlength={10000}
                      value={state.body}
                      onKeyDown={(event) => {
                        if (
                          event.key === "Enter" &&
                          !event.shiftKey &&
                          !event.isComposing &&
                          !event.repeat &&
                          (event.metaKey || event.ctrlKey)
                        ) {
                          event.preventDefault();
                          if (!state.busy && state.body.trim()) event.currentTarget.form?.requestSubmit();
                        }
                      }}
                      onInput={(event) =>
                        setState((draft) => {
                          draft.body = event.currentTarget.value;
                        })
                      }
                    />
                    <IconButton
                      type="submit"
                      label={t("rooms.send")}
                      size="icon-lg"
                      disabled={state.busy || !state.body.trim()}
                    >
                      <ArrowUp aria-hidden="true" />
                    </IconButton>
                  </form>
                </Show>
                <Show when={state.tab === "memory"}>
                  <form
                    class="rooms-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void mutate({
                        kind: "memory",
                        roomId: room().id,
                        ...state.memory,
                        base_version: state.memory.version,
                      });
                    }}
                  >
                    <For each={["about", "decided", "open"] as const}>
                      {(part) => (
                        <label>
                          {t(part === "about" ? "rooms.about" : part === "decided" ? "rooms.decided" : "rooms.open")}
                          <Textarea
                            maxlength={1000}
                            value={state.memory[part]}
                            onInput={(event) =>
                              setState((draft) => {
                                draft.memory[part] = event.currentTarget.value;
                              })
                            }
                          />
                        </label>
                      )}
                    </For>
                    <Button type="submit" disabled={state.busy}>
                      {t("common.save")}
                    </Button>
                  </form>
                </Show>
                <Show when={state.tab === "tasks"}>
                  <form
                    class="rooms-actions"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void mutate({ kind: "task-create", roomId: room().id, title: state.task });
                    }}
                  >
                    <label>
                      {t("rooms.taskTitle")}
                      <Input
                        required
                        maxlength={200}
                        value={state.task}
                        onInput={(event) =>
                          setState((draft) => {
                            draft.task = event.currentTarget.value;
                          })
                        }
                      />
                    </label>
                    <Button type="submit" disabled={state.busy || !state.task.trim()}>
                      {t("rooms.addTask")}
                    </Button>
                  </form>
                  <label>
                    {t("rooms.reason")}
                    <Input
                      maxlength={500}
                      value={state.reason}
                      onInput={(event) =>
                        setState((draft) => {
                          draft.reason = event.currentTarget.value;
                        })
                      }
                    />
                  </label>
                  <div class="rooms-board">
                    <For each={["pending", "in_progress", "blocked", "done"] as const}>
                      {(status) => (
                        <section>
                          <h2>
                            {t(
                              status === "pending"
                                ? "rooms.pending"
                                : status === "in_progress"
                                  ? "rooms.inProgress"
                                  : status === "blocked"
                                    ? "rooms.blocked"
                                    : "rooms.done",
                            )}
                          </h2>
                          <For each={state.detail.tasks?.filter((task) => task.status === status)}>
                            {(task) => (
                              <article>
                                <p>{task.title}</p>
                                <small>{task.claimed_by ?? task.blocked_reason}</small>
                                <div class="rooms-actions">
                                  <For
                                    each={
                                      task.status === "in_progress"
                                        ? task.mine
                                          ? (["renew", "done", "block", "release"] as const)
                                          : []
                                        : task.status === "done"
                                          ? []
                                          : (["claim"] as const)
                                    }
                                  >
                                    {(action) => (
                                      <Button
                                        size="xs"
                                        variant="ghost"
                                        disabled={state.busy}
                                        onClick={() =>
                                          void mutate({
                                            kind: "task-action",
                                            roomId: room().id,
                                            taskId: task.id,
                                            action,
                                            reason: state.reason,
                                          })
                                        }
                                      >
                                        {t(
                                          action === "claim"
                                            ? "rooms.claim"
                                            : action === "renew"
                                              ? "rooms.renew"
                                              : action === "done"
                                                ? "rooms.done"
                                                : action === "block"
                                                  ? "rooms.block"
                                                  : "rooms.release",
                                        )}
                                      </Button>
                                    )}
                                  </For>
                                </div>
                              </article>
                            )}
                          </For>
                        </section>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            )}
          </Show>
        </div>
      </Show>
    </section>
  );
}
