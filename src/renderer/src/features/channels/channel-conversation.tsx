import { bridgedAuthorOrigin } from "@pokebots/contracts/channel-bridge";
import { roomAuthorPicture, sharedRoomFace } from "@pokebots/contracts/shared-rooms";
/*
 * The open channel as the props of the conversation view. The desktop and the browser client build
 * the view from the same channel store; each gives the reader, the waiting requests and the routine
 * host from its own contexts.
 */

import { leadingAddress } from "@pokebots/contracts/chat-tag-references";
import {
  type AgentApproval,
  type AgentEvent,
  type BrowserTakeoverRequest,
  type ChannelPage,
  channelBrowserAgent,
} from "@pokebots/contracts/ipc";
import { roomConversation } from "@pokebots/contracts/room-threads";
import type { AgentMessage } from "@pokebots/ui/data";
import type { ChatMessageAuthor } from "@pokebots/ui/features/conversation/ChatMessageRow";
import { unloadedHistory } from "@pokebots/ui/features/conversation/ChatScrollRail";
import { useText } from "@pokebots/ui/text";
import { createEffect, createMemo } from "solid-js";
import { channelAwaitingReplies } from "../../awaiting-replies";
import type {
  AgentSettingsRequest,
  ConversationChannelSource,
  PromptAnswerOptions,
  SendMessageResult,
} from "../conversation/conversation-types";
import { readerCanDeleteMessage } from "../conversation/message-delete-access";
import { mentionedBots, roomGuests } from "../shared-rooms/room-view";
import {
  ChannelAboveComposer,
  ChannelEmptyState,
  ChannelHeaderActions,
  ChannelHeaderTitle,
  type ChannelRoutineHost,
  ChannelSettingsPane,
} from "./ChannelConversationParts";
import {
  activeChannelRuns,
  channelApproval,
  channelBrowserTakeover,
  channelMessageHasContent,
  channelWorkers,
  channelWorkingTurns,
  firstUnreadChannelMessageId,
  liveChannelPrompt,
  sentChannelMessageId,
  waitingChannelPrompt,
} from "./channel-conversation-rows";
import { createChannelRows } from "./channel-rows";
import { useChannels } from "./channels-context";
import { createRoomThreads } from "./room-threads";

/** The main chat of a room reads older pages until it has this many messages. */
const MAIN_CHAT_MIN = 20;

export interface ChannelConversationEnvironment {
  channelId: string;
  /** Is the stamped sender of a message the reader? */
  isOwnSender: (senderId: string) => boolean;
  /** Whether the host answers. Until it does, no command goes to it. */
  connectionReady: () => boolean;
  routines: ChannelRoutineHost;
  /** Every approval that waits on the host. The channel shows the ones of its own work. */
  approvals: () => readonly AgentApproval[];
  /** Every browser takeover that waits on the host. */
  takeovers: () => readonly BrowserTakeoverRequest[];
  /** Every question that waits on the host. A saved card with no answer is open only while its question is here. */
  prompts: () => readonly Extract<AgentEvent, { type: "prompt" }>[];
  /** The hidden agents that the host stops. A host with `agent-hidden-work` stops none. */
  pausedAgentIds: () => ReadonlySet<string>;
}

/** Must run inside the view that shows the channel: it reads the channel store and the interface text. */
export function createChannelConversation(env: ChannelConversationEnvironment) {
  const channels = useChannels();
  const { t, errorDetails } = useText();
  const channelId = env.channelId;
  const page = () => {
    const current = channels.state.page;
    return current?.channel.id === channelId ? current : null;
  };
  const summary = () => channels.state.channels.find((channel) => channel.id === channelId);
  const threads = () => summary()?.threads;
  const room = () => page()?.channel.room ?? summary()?.room;
  const threadsAvailable = () => room() !== undefined && channels.roomThreadsSupported();
  const readOnly = () => page()?.channel.archived === true || room()?.connection === "removed";
  const memberThreadIds = createMemo(() => new Set(threads()?.map((thread) => thread.threadId)));
  /** An agent that the host stops gets no tab here, as it gets no work. A member with no thread here cannot use a tab yet. */
  const browserOwner = createMemo(() => {
    const channel = page()?.channel;
    const allowed = channel ? channelBrowserAgent(channel) : false;
    if (!channel || allowed === false) return null;
    const paused = env.pausedAgentIds();
    const owners = channel.members.flatMap((member) => {
      const threadId = threads()?.find((thread) => thread.agentId === member.agentId)?.threadId;
      return threadId && !paused.has(member.agentId) ? [{ agentId: member.agentId, threadId }] : [];
    });
    if (typeof allowed === "string") return owners.find((owner) => owner.agentId === allowed) ?? null;
    return owners.find((owner) => owner.agentId === channel.leadAgentId) ?? owners[0] ?? null;
  });
  const agentName = (agentId: string | null | undefined) => {
    const agent = channels.agents().find((candidate) => candidate.id === agentId);
    const authored = page()?.messages.find((entry) => entry.author.id === agentId);
    return agent?.name ?? authored?.author.name ?? t("chat.message.agentFallback");
  };

  /** The main chat of the channel: a room keeps the replies of a thread out of it. */
  const mainPage = createMemo(() => {
    const current = page();
    return current && threadsAvailable() ? roomConversation(current, null) : current;
  });
  const ownRow = (row: AgentMessage) =>
    row.author === "you" && row.senderMember !== undefined && env.isOwnSender(row.senderMember.id);
  const messages = createChannelRows(mainPage, ownRow);
  /** The first unread message, with the threads. The host counts the replies of a thread too. */
  const firstUnread = createMemo(() =>
    firstUnreadChannelMessageId(
      page()?.messages.filter(channelMessageHasContent) ?? [],
      summary()?.unreadCount ?? 0,
      env.isOwnSender,
    ),
  );
  /** The unread messages of the main chat: where they start, and how many they are. */
  const mainUnread = createMemo((): { firstId: string | null; count: number } => {
    const count = summary()?.unreadCount ?? 0;
    const all = page()?.messages ?? [];
    const start = all.findIndex((entry) => entry.id === firstUnread());
    if (start < 0 || !all.some((entry) => entry.threadRootId !== undefined)) return { firstId: firstUnread(), count };
    const unread = all.slice(start).filter((entry) => channelMessageHasContent(entry));
    const main = threadsAvailable() ? unread.filter((entry) => entry.threadRootId === undefined) : unread;
    return { firstId: main[0]?.id ?? null, count: Math.max(0, count - (unread.length - main.length)) };
  });
  const unreadCount = () => mainUnread().count;
  const stoppedTurns = new Set<string>();
  const workingTurns = createMemo(() => {
    const current = mainPage();
    return current ? channelWorkingTurns(current, stoppedTurns) : [];
  });

  const waiting = createMemo(() => {
    const current = page();
    return current ? waitingChannelPrompt(current, threads(), env.prompts()) : null;
  });
  const prompt = createMemo((): Extract<AgentEvent, { type: "prompt" }> | undefined => {
    const found = waiting();
    if (!found) {
      const current = page();
      return current ? liveChannelPrompt(current, threads(), env.prompts()) : undefined;
    }
    const agentId = found.entry.author.id;
    return {
      type: "prompt",
      requestId: found.prompt.requestId,
      agentId,
      threadId: threads()?.find((thread) => thread.agentId === agentId)?.threadId ?? "",
      turnId: found.entry.message.turnId ?? "",
      questions: found.prompt.questions,
    };
  });
  const approval = createMemo(() => {
    const current = page();
    return current ? channelApproval(current, threads(), env.approvals()) : undefined;
  });
  const browserTakeover = createMemo(() => {
    const current = page();
    return current ? channelBrowserTakeover(current, threads(), env.takeovers()) : undefined;
  });
  const activeRuns = createMemo(() => {
    const current = mainPage();
    return current ? activeChannelRuns(current) : [];
  });

  /*
   * Sidebar Edit and the schedule open the settings through the store. The view opens its pane once
   * for each request, so the store request is taken and cleared.
   */
  let settingsNonce = 0;
  const settingsRequest = createMemo<AgentSettingsRequest | null>((previous) => {
    if (channels.state.editing !== "settings" || channels.state.selectedId !== channelId) return previous ?? null;
    settingsNonce += 1;
    return { agentId: channelId, nonce: settingsNonce };
  });
  createEffect(
    () => channels.state.editing === "settings" && channels.state.selectedId === channelId,
    (requested) => {
      if (requested) channels.closeEditor();
    },
  );

  /**
   * The id of the stored message is read from the page after the send. A failure throws to the
   * view, which keeps the message as not sent; its Retry sends the same operation id again.
   */
  async function sendMessage(input: {
    text: string;
    attachmentDraftIds: string[];
    replyToMessageId: string | null;
    clientMessageId?: string | undefined;
    /** The first message of the thread that the message goes to. The main chat without it. */
    rootId?: string | undefined;
  }): Promise<SendMessageResult> {
    const body = input.text;
    if (!env.connectionReady() || readOnly()) return { error: t("channel.error.action") };
    const sequenceBefore = page()?.throughSequence ?? 0;
    // A request that opens with a member is addressed to that member, the way a reader writes it. A
    // mention later in the text is a reference that the owner of the work can see. The host reads
    // every opening mention from the text; the field names the first one for a host that reads one.
    const mention = leadingAddress(body).mentions.find((tag) => mentionAgents().some((agent) => agent.id === tag.id));
    try {
      const after = await channels.send({
        type: "send",
        operationId: input.clientMessageId ?? crypto.randomUUID(),
        channelId,
        text: body,
        recipientAgentId: mention?.id ?? null,
        replyToMessageId: input.replyToMessageId,
        attachmentDraftIds: input.attachmentDraftIds,
        ...(input.rootId === undefined ? {} : { threadRootId: input.rootId }),
      });
      const messageId = sentChannelMessageId(after, sequenceBefore, body, env.isOwnSender);
      return messageId ? { messageId } : { error: t("channel.error.action") };
    } catch (error) {
      // The reason alone can be the generic text, so the reference says which failure it was.
      const details = errorDetails(error, t("channel.error.action"));
      return { error: details.message, reference: details.reference };
    }
  }

  /** An answer that fails goes to the card that shows it, when it has one. */
  async function respond(action: () => Promise<void>, options?: PromptAnswerOptions): Promise<boolean> {
    if (!env.connectionReady() || readOnly()) return false;
    let failed = false;
    const done = await channels.perform(async () => {
      try {
        await action();
      } catch (error) {
        if (!options?.onError) throw error;
        failed = true;
        options.onError(error);
      }
    });
    return done && !failed;
  }

  /**
   * One stop at a time, and none after the first that fails: the controller keeps one failed command
   * for its retry, and a later stop that succeeds would clear the error of the one that failed.
   */
  let rowStopping = false;
  async function stopWork(runs: readonly string[]) {
    if (!env.connectionReady()) return;
    for (const taskId of runs) {
      const stopped = await channels.command({
        type: "stop",
        operationId: crypto.randomUUID(),
        channelId,
        taskId,
        recipientAgentId: null,
      });
      if (!stopped) return;
    }
  }

  /* The page changes with each streamed word, and a new list draws every mention again. */
  const namedBots = createMemo(
    () => {
      const current = room();
      return current ? mentionedBots(current, page()?.messages ?? []) : [];
    },
    { equals: (before, after) => JSON.stringify(before) === JSON.stringify(after) },
  );

  const guests = () => {
    const current = room();
    if (!current) return undefined;
    return roomGuests(current);
  };
  /** The agents that a mention can name: the members. A hidden agent gets no work here either. */
  const mentionAgents = () => {
    const members = new Set(page()?.channel.members.map((member) => member.agentId));
    return channels.agents().filter((agent) => members.has(agent.id));
  };
  const agentAuthor = (id: string): ChatMessageAuthor => {
    if (room()) {
      const agent = channels.agents().find((candidate) => candidate.id === id);
      const shared = page()?.messages.findLast((entry) => entry.author.id === id)?.author.shared;
      if (agent) return { kind: "agent", name: agent.name, agent, avatarSeed: id, owner: t("sharedRooms.you") };
      if (shared?.kind === "agent") {
        const face = sharedRoomFace(room()?.people ?? [], shared.owner ?? "", shared.name, shared.look);
        return {
          kind: "agent",
          name: shared.name,
          avatarUrl: roomAuthorPicture(room()?.people ?? [], shared.owner ?? "", shared.name),
          avatarSeed: face.seed,
          avatarHue: face.hue,
          avatarColor: face.color,
          owner: shared.you ? t("sharedRooms.you") : shared.owner,
        };
      }
    }
    // An agent on another server, through a linked room: the name, then the server.
    const bridged = bridgedAuthorOrigin({ id, name: agentName(id) });
    if (bridged)
      return {
        kind: "agent",
        name: bridged.sender,
        avatarSeed: id,
        origin: { server: bridged.server, serverKey: bridged.serverKey },
      };
    return {
      kind: "agent",
      name: agentName(id),
      agent: channels.agents().find((candidate) => candidate.id === id),
      avatarSeed: id,
    };
  };
  const workersOf = (current: ChannelPage) =>
    channelWorkers(current, channels.agents(), t("chat.activity.agentFallback"), env.pausedAgentIds());
  async function markRead() {
    const current = page();
    if (!current || !env.connectionReady()) return;
    await channels.command({
      type: "read",
      channelId,
      throughSequence: current.throughSequence,
      operationId: crypto.randomUUID(),
    });
  }
  const threadViews = createRoomThreads({
    available: () => threadsAvailable() && !readOnly(),
    page,
    loadOlder: channels.loadOlder,
    ownRow,
    ownAuthor: (author) => env.isOwnSender(author.id),
    agentAuthor,
    workers: workersOf,
    activeRuns: activeChannelRuns,
    stop: (current) => void stopWork(activeChannelRuns(current)),
    mentionAgents,
    guests,
    send: ({ rootId, ...input }) => sendMessage({ ...input, rootId }),
  });
  // The replies of a long thread can fill the loaded page, so the main chat reads more until it has a view.
  createEffect(
    () => {
      const current = page();
      const main = mainPage();
      return current && main && main !== current && main.messages.length < MAIN_CHAT_MIN ? current.olderCursor : null;
    },
    (cursor) => {
      if (cursor) void channels.loadOlder();
    },
  );
  // Only replies in threads are new. No divider can show for them, so the open room counts as read.
  createEffect(
    () => threadsAvailable() && (summary()?.unreadCount ?? 0) > 0 && mainUnread().firstId === null && page() !== null,
    (threadsOnly) => {
      if (threadsOnly && channels.canMarkRead()) void markRead();
    },
  );

  const source: ConversationChannelSource = {
    id: channelId,
    name: () => room()?.name ?? page()?.channel.name ?? summary()?.name ?? "",
    readOnly,
    readOnlyNotice: () => (room()?.connection === "removed" ? t("sharedRooms.removed") : undefined),
    placeholder: () => {
      const current = room();
      return current ? t("sharedRooms.messageEveryone", { name: current.name }) : undefined;
    },
    guests,
    sharedRoom: () => room() !== undefined,
    roomPhoto: (name) => roomAuthorPicture(room()?.people ?? [], name),
    mentionedGuests: namedBots,
    HeaderActions: () => <ChannelHeaderActions channelId={channelId} />,
    attachmentsHidden: () => room()?.features.includes("files") === false,
    ownMessage: ownRow,
    author: (message) => agentAuthor(message.senderAgentId ?? ""),
    workers: () => {
      const current = mainPage();
      return current ? workersOf(current) : [];
    },
    threads: threadViews,
    memberThreadIds,
    browserOwner,
    workingTurns,
    interactionAgentName: () => {
      const agentId = approval()?.agentId ?? browserTakeover()?.agentId ?? prompt()?.agentId;
      return agentId ? agentName(agentId) : undefined;
    },
    awaitingReplies: () => {
      const current = mainPage();
      if (!current || current.channel.archived) return [];
      return channelAwaitingReplies({
        tasks: current.tasks,
        agents: channels.agents(),
        name: (id) => (id ? agentName(id) : t("sidebar.section.unassigned")),
      });
    },
    // The existing Stop of a task. The stopped-task card above the composer then offers Continue,
    // Reassign and Cancel for it.
    // One stop at a time, as in stopWork: a second click while a stop runs does nothing, so that a
    // stop that succeeds does not clear the error of one that failed.
    stopAwaitingReply: (taskId) => {
      if (rowStopping || !env.connectionReady() || readOnly()) return;
      rowStopping = true;
      void channels
        .command({ type: "stop", operationId: crypto.randomUUID(), channelId, taskId, recipientAgentId: null })
        .finally(() => {
          rowStopping = false;
        });
    },
    HeaderTitle: (props) => <ChannelHeaderTitle channelId={channelId} onOpenSettings={props.onOpenSettings} />,
    SettingsPane: (props) => (
      <ChannelSettingsPane
        channelId={channelId}
        routines={env.routines}
        maxWidth={props.maxWidth}
        onWidthChange={props.onWidthChange}
        onClose={props.onClose}
      />
    ),
    AboveComposer: () => <ChannelAboveComposer channelId={channelId} />,
    EmptyState: () => <ChannelEmptyState channelId={channelId} />,
  };

  const deleteMessage = (messageId: string) => channels.deleteMessage(channelId, messageId);
  /** Whether the reader may delete `message`: their own, or any message for this computer or an admin. */
  const canDeleteMessage = (message: AgentMessage) =>
    !readOnly() &&
    readerCanDeleteMessage(message, { deleteAny: channels.deletesAnyMessage(), isOwnSender: env.isOwnSender });

  return {
    source,
    loaded: () => page() !== null,
    messages,
    unreadCount,
    firstUnreadMessageId: () => mainUnread().firstId,
    hasOlder: () => Boolean(page()?.olderCursor),
    unloadedHistory: () => unloadedHistory(page()),
    mentionAgents,
    activeTurnId: () => activeRuns()[0] ?? null,
    prompt,
    promptUiBlock: () => waiting()?.entry.message.uiBlock,
    approval,
    browserTakeover,
    settingsRequest,
    onSendMessage: (
      text: string,
      attachmentDraftIds: string[],
      replyToMessageId: string | null,
      _target?: unknown,
      clientMessageId?: string,
    ) => sendMessage({ text, attachmentDraftIds, replyToMessageId, clientMessageId }),
    onMarkRead: markRead,
    onLoadOlder: () => void channels.loadOlder(),
    onAnswerPrompt: (answers: Record<string, string[]>, options?: PromptAnswerOptions) => {
      const requestId = prompt()?.requestId;
      if (requestId === undefined) return Promise.resolve(false);
      return respond(() => channels.port().agent.respondToPrompt({ requestId, answers }), options);
    },
    onRespondToApproval: (decision: "accept" | "decline") => {
      const requestId = approval()?.requestId;
      if (requestId === undefined) return Promise.resolve(false);
      return respond(() => channels.port().agent.respondToApproval({ requestId, decision }));
    },
    onRespondToBrowserTakeover: (decision: "complete" | "cancel") => {
      const requestId = browserTakeover()?.requestId;
      if (requestId === undefined) return Promise.resolve(false);
      return respond(() => channels.port().agent.respondToBrowserTakeover({ requestId, decision }));
    },
    onStop: () => void stopWork(activeRuns()),
    /** The Delete action of the channel. A host without `message-delete-v1` has none. */
    deleteMessageAction: () => (channels.messageDeletionSupported() ? deleteMessage : undefined),
    canDeleteMessage,
  };
}
