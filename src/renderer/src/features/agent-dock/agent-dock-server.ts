// The agent chats of one server for the windows above the other apps: the agent dock and Quick Chat.
import type { AgentProviderRef } from "@pokebots/contracts/agent-providers";
import { leadingAddress } from "@pokebots/contracts/chat-tag-references";
import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import {
  AGENT_DOCK_LIMITS,
  type AgentDockApproval,
  type AgentDockBackupModel,
  type AgentDockPrompt,
  type AgentDockResult,
  type AgentDockSeatRef,
  type AgentDockTakeover,
  type AgentDockTakeoverPage,
  type AgentDockUsageLimit,
  type ChannelPage,
  type ChannelSummary,
  isAttachmentSummary,
  sameAgentModelChoice,
} from "@pokebots/contracts/ipc";
import { approvalIsCut } from "@pokebots/team-client/runtime-attention";
import type { AgentMessage } from "@pokebots/ui/data";
import {
  type AgentDockChatModel,
  type AgentDockSendResult,
  type AgentDockChannel as AgentDockUiChannel,
  type AgentDockSeat as AgentDockUiSeat,
  agentDockSeatKey,
} from "@pokebots/ui/features/agent-dock/AgentDock";
import { isDockMessage } from "@pokebots/ui/features/agent-dock/AgentDockChatLog";
import type { UsageLimitAskCardProps } from "@pokebots/ui/features/conversation/BackupModels";
import { markdownPlainText } from "@pokebots/ui/features/conversation/MarkdownMessageText";
import { sidebarAgentOrder } from "@pokebots/ui/features/sidebar/sidebar-agent-order";
import { sidebarChannelWaits, sidebarUnreadBadge } from "@pokebots/ui/features/sidebar/sidebar-agent-states";
import type { SidebarAgentState } from "@pokebots/ui/features/sidebar/sidebar-types";
import { useText } from "@pokebots/ui/text";
import { createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js";
import { useTurns } from "../../turns";
import { useAuth } from "../account/account-context";
import { useAgentTasks } from "../agent-tasks/agent-tasks-context";
import { createAgentActivity } from "../agents/agent-activity";
import { attentionKey } from "../agents/agent-runtime-snapshot";
import { useAgents } from "../agents/agents-context";
import { useBrowserTabs } from "../browser/browser-context";
import {
  channelConversationRows,
  channelMessageHasContent,
  channelWorkingTurns,
  sentChannelMessageId,
} from "../channels/channel-conversation-rows";
import { useChannels } from "../channels/channels-context";
import { browserSecretVault } from "../conversation/browser-secret-vault";
import { useConversation } from "../conversation/conversation-context";
import { latestVisibleAgentMessageId } from "../conversation/conversation-read-state";
import { createAgentMessageDeleteAccess, desktopAgentMessageDeleteAccess } from "../conversation/message-delete-access";
import { narrationRows, placeTurnRowsByTime } from "../conversation/narration-rows";
import { usageLimitAskFrom } from "../conversation/usage-limit-ask";
import { serverSupportsCapability } from "../servers/server-capabilities";
import { useServers } from "../servers/servers-context";
import { useSidebar } from "../sidebar/sidebar-context";
import { isReaderAuthor } from "../team/reader-identity";
import { usePresence } from "../team/team-context";
import type { DockAnswerAction } from "./agent-dock-chat";
import { agentDockSeats, sameAgentDockSeats, setAgentDockSeats, useAgentDockPreference } from "./agent-dock-preference";

/** The seats, the agents, the channels and the chats of one server's dock, and what its actions change. */
export function createServerDock(
  serverId: string,
  options: {
    readWhenHidden: boolean;
    /**
     * One chat with no seats and no finished work, as in Quick Chat. `shows` is false while the user does
     * not see its messages. After a lost connection, only the open chat is loaded again.
     */
    chatOnly?: { shows: () => boolean };
  },
) {
  const { activeAgentId, agentList, userHiddenAgentIds, agentStatus, modelOptions, updateAgent, appendUiError } =
    useAgents();
  const { conversations, markAgentMessagesRead, loadLatestAgentMessages, clearRecentReply, presentPromptResolution } =
    useConversation();
  const { workingTurns, agentStates, agentMoods } = createAgentActivity();
  const agentTasks = useAgentTasks();
  const { sidebarLayout, pinnedSidebarItems } = useSidebar();
  const channels = useChannels();
  const {
    approvals,
    pendingPrompts,
    respondToApprovalRequest,
    answerPromptRequest,
    respondToBrowserTakeoverRequest,
    queues,
    usageLimits,
    usageLimitedModels,
    waitedUsageLimits,
    setWaitedUsageLimits,
  } = useTurns();
  const { readerMemberId } = usePresence();
  const auth = useAuth();
  const { activeServer } = useServers();
  const { browserTabs } = useBrowserTabs();
  const { t, errorMessage } = useText();
  const preference = useAgentDockPreference();
  const seatRefs = createMemo(
    () =>
      agentDockSeats(
        serverId,
        () =>
          sidebarAgentOrder(agentList(), {
            layout: sidebarLayout(),
            pinnedItems: pinnedSidebarItems(),
            hiddenAgentIds: userHiddenAgentIds(),
          }).map((agent) => agent.id),
        userHiddenAgentIds(),
      ),
    { equals: sameAgentDockSeats },
  );
  const [openSeat, setOpenSeat] = createSignal<AgentDockSeatRef | null>(null);
  const openChannelId = createMemo(() => {
    const seat = openSeat();
    return seat?.kind === "channel" ? seat.id : null;
  });
  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });
  /** A send that failed. A retry of the same text keeps its operation, so the channel gets the message once. */
  let failedSend: { channelId: string; text: string; operationId: string } | null = null;

  const saveSeats = (seats: readonly AgentDockSeatRef[]) => setAgentDockSeats(serverId, seats);
  const seated = (seat: AgentDockSeatRef) => seatRefs().some((item) => item.kind === seat.kind && item.id === seat.id);

  /* A deleted or hidden agent, and a deleted channel, leave the dock without a change to the saved list:
     a list that is still loading must not empty the dock. */
  const shownAgents = createMemo(() => agentList().filter((agent) => !userHiddenAgentIds().has(agent.id)));
  const shownChannels = createMemo(() =>
    channels.supported() ? channels.state.channels.filter((channel) => !channel.archived) : [],
  );
  /* A wait in a channel thread goes to the channel, as in the sidebar. */
  const channelWaits = createMemo(() => {
    const prompts = Object.values(pendingPrompts());
    return sidebarChannelWaits({
      channels: shownChannels(),
      prompts: prompts.flatMap((event) => (event?.type === "prompt" ? [event] : [])),
      takeovers: prompts.flatMap((event) => (event?.type === "browser-takeover-requested" ? [event.request] : [])),
      approvals: approvals(),
    });
  });
  /* The badge of the sidebar row; work that runs shows when the channel has no other badge. */
  const channelState = (channel: ChannelSummary): SidebarAgentState | undefined =>
    sidebarUnreadBadge(channel.unreadCount, channelWaits()[channel.id]) ??
    (channel.activeTasks > 0 ? { kind: "working" } : undefined);
  /* With the setting on, an agent or a channel that is not on the dock shows at its end while it has a new
     message or waits for the user, and while its chat is open. A seat that came first stays first. */
  const temporaryRefs = createMemo(
    (previous: readonly AgentDockSeatRef[] = []): AgentDockSeatRef[] => {
      if (options.chatOnly || !preference().activeSeats) return [];
      const open = openSeat();
      const savedKeys = new Set(seatRefs().map(agentDockSeatKey));
      const shows = (seat: AgentDockSeatRef, state: SidebarAgentState | undefined) =>
        !savedKeys.has(agentDockSeatKey(seat)) &&
        (callsForUser(state) || (open?.kind === seat.kind && open.id === seat.id));
      const active = [
        ...shownAgents().flatMap((agent): AgentDockSeatRef[] => {
          const seat: AgentDockSeatRef = { kind: "agent", id: agent.id };
          return shows(seat, agentStates()[agent.id]) ? [seat] : [];
        }),
        ...shownChannels().flatMap((channel): AgentDockSeatRef[] => {
          const seat: AgentDockSeatRef = { kind: "channel", id: channel.id };
          return shows(seat, channelState(channel)) ? [seat] : [];
        }),
      ];
      const activeKeys = new Set(active.map(agentDockSeatKey));
      const kept = previous.filter((seat) => activeKeys.has(agentDockSeatKey(seat)));
      const keptKeys = new Set(kept.map(agentDockSeatKey));
      const added = active.filter((seat) => !keptKeys.has(agentDockSeatKey(seat)));
      /* The dock window shows at most AGENT_DOCK_LIMITS.seats seats; the seats of the user come first.
         A saved seat of a deleted or hidden agent does not show, so it takes no place. */
      const shownKeys = new Set([
        ...shownAgents().map((agent) => agentDockSeatKey({ kind: "agent", id: agent.id })),
        ...shownChannels().map((channel) => agentDockSeatKey({ kind: "channel", id: channel.id })),
      ]);
      const savedShown = [...savedKeys].filter((key) => shownKeys.has(key)).length;
      return [...kept, ...added].slice(0, Math.max(0, AGENT_DOCK_LIMITS.seats - savedShown));
    },
    { equals: sameAgentDockSeats },
  );
  const seats = createMemo((): AgentDockUiSeat[] => {
    if (options.chatOnly) return [];
    const agents = new Map(shownAgents().map((agent) => [agent.id, agent]));
    const channelById = new Map(shownChannels().map((channel) => [channel.id, channel]));
    const seat = (ref: AgentDockSeatRef, temporary: boolean): AgentDockUiSeat[] => {
      if (ref.kind === "agent") {
        const agent = agents.get(ref.id);
        return agent
          ? [{ kind: "agent", agent, mood: agentMoods()[ref.id] ?? "idle", state: agentStates()[ref.id], temporary }]
          : [];
      }
      const channel = channelById.get(ref.id);
      return channel
        ? [{ kind: "channel", channel: dockChannel(channel), state: channelState(channel), temporary }]
        : [];
    };
    return [...seatRefs().flatMap((ref) => seat(ref, false)), ...temporaryRefs().flatMap((ref) => seat(ref, true))];
  });
  /* The add menu offers what the dock does not show, also as a temporary seat. */
  const onDock = createMemo(() => new Set([...seatRefs(), ...temporaryRefs()].map(agentDockSeatKey)));
  const available = createMemo(() =>
    shownAgents().filter((agent) => !onDock().has(agentDockSeatKey({ kind: "agent", id: agent.id }))),
  );
  const availableChannels = createMemo(() =>
    shownChannels()
      .filter((channel) => !onDock().has(agentDockSeatKey({ kind: "channel", id: channel.id })))
      .map(dockChannel),
  );

  const isOwnSender = (senderId: string) => {
    const state = auth.centralAuth();
    return isReaderAuthor(senderId, {
      memberId: readerMemberId(),
      accountUserId: state.status === "signed_in" ? state.user.id : null,
      onOwnComputer: activeServer()?.kind === "local",
    });
  };

  /* The page of the open channel: the one the main window shows, or one that the dock reads itself. A
     change of the channel on the host reads it again. */
  const [readPage, setReadPage] = createSignal<ChannelPage | null>(null);
  const channelPage = (channelId: string): ChannelPage | null => {
    const selected = channels.state.page;
    if (selected?.channel.id === channelId) return selected;
    const read = readPage();
    return read?.channel.id === channelId ? read : null;
  };
  let readId = 0;
  /** The channel that a read runs for. Changes during that read start one more read when it ends. */
  let reading: string | null = null;
  let readAgain = false;
  const readChannel = (channelId: string) => {
    if (reading === channelId) {
      readAgain = true;
      return;
    }
    const id = ++readId;
    reading = channelId;
    readAgain = false;
    void channels
      .port()
      .agent.readChannel({ channelId })
      .then((page) => {
        if (!disposed && id === readId && openChannelId() === channelId) setReadPage(page);
      })
      .catch(() => undefined)
      .finally(() => {
        if (id !== readId) return;
        reading = null;
        if (readAgain && !disposed && openChannelId() === channelId) readChannel(channelId);
      });
  };
  /* The main window that leaves the open channel stops updating its page, so the dock reads it again. */
  const mainChannelId = createMemo(() => channels.state.page?.channel.id ?? null);
  createEffect(
    () => [openChannelId(), mainChannelId()] as const,
    ([channelId, mainId]) => {
      if (channelId && mainId !== channelId) readChannel(channelId);
    },
  );
  onCleanup(
    channels.onChange((changed) => {
      const channelId = openChannelId();
      if (!channelId || (changed !== null && changed !== channelId)) return;
      if (channels.state.page?.channel.id !== channelId) readChannel(channelId);
    }),
  );

  /* The channel that the chat shows. It stays after a close, so the chat keeps its rows while it fades. */
  const shownChannelId = createMemo((previous?: string | null) => openChannelId() ?? previous ?? null);
  /* The dock shows a message with no sender as the reader's own. A signed-in reader's messages carry their sender. */
  const ownCopies = new WeakMap<AgentMessage, AgentMessage>();
  const asOwn = (message: AgentMessage): AgentMessage => {
    if (message.author !== "you" || !message.senderMember || !isOwnSender(message.senderMember.id)) return message;
    /* A copy stays the same while the text, the kind and the files of its message stay: the chat reads it
       again for each streamed word of an answer, and a new copy would draw the row again. */
    const copy = ownCopies.get(message);
    if (copy && copy.body === message.body && copy.kind === message.kind && copy.attachments === message.attachments)
      return copy;
    const { senderMember: _own, ...own } = message;
    ownCopies.set(message, own);
    return own;
  };
  /* The rows of the shown channel. */
  const channelMessages = createMemo((): AgentMessage[] => {
    const channelId = shownChannelId();
    const page = channelId ? channelPage(channelId) : null;
    if (!page) return [];
    return withStepAnswers(
      channelConversationRows(page.messages.filter(channelMessageHasContent), page.tasks).map(asOwn),
      new Set(channelWorkingTurns(page, new Set())),
      (row) => agentList().find((agent) => agent.id === row.senderAgentId)?.provider,
    );
  });
  const agentMessages = (agentId: string): AgentMessage[] => {
    const running = workingTurns()[agentId];
    /* A turn that waits for an answer shows its last note above the question, as the main chat does:
       the question is often about it, such as a draft to approve (#12544). */
    const asking = promptOf({ kind: "agent", id: agentId })?.turnId;
    return withStepAnswers(
      (conversations[agentId]?.messages ?? []).map(asOwn),
      new Set(running && running !== asking ? [running] : []),
      () => agentList().find((agent) => agent.id === agentId)?.provider,
    );
  };

  /* The answers that failed, by request. A failure shows the card's controls again. */
  const [failedAnswers, setFailedAnswers] = createSignal<Record<string, number>>({});
  const attemptOf = (key: string) => Math.min(failedAnswers()[key] ?? 0, AGENT_DOCK_LIMITS.count);
  const failed = (key: string) => {
    if (!disposed) setFailedAnswers((current) => ({ ...current, [key]: (current[key] ?? 0) + 1 }));
  };
  /** The threads whose requests show in the seat's chat: the agent's own chat, or the threads of the channel. */
  const threadsOf = (seat: AgentDockSeatRef): readonly { agentId: string; threadId: string }[] =>
    seat.kind === "agent"
      ? shownAgents().flatMap((agent) =>
          agent.id === seat.id && agent.threadId ? [{ agentId: agent.id, threadId: agent.threadId }] : [],
        )
      : (shownChannels().find((channel) => channel.id === seat.id)?.threads ?? []);
  /** The oldest approval of the seat, the same one that the main chat shows. The user answers it in the dock chat. */
  const approvalOf = (seat: AgentDockSeatRef): AgentDockApproval | null => {
    const threads = threadsOf(seat);
    const approval = approvals().find((item) =>
      threads.some((thread) => thread.agentId === item.agentId && thread.threadId === item.threadId),
    );
    if (!approval) return null;
    return {
      approval,
      attempt: attemptOf(answerKey("approval", approval.agentId, approval.requestId)),
      cut: approvalIsCut(approval),
    };
  };
  /** The question that a thread of the seat waits for. */
  const promptOf = (seat: AgentDockSeatRef): AgentDockPrompt | null => {
    for (const thread of threadsOf(seat)) {
      const event = pendingPrompts()[attentionKey(thread.agentId, thread.threadId)];
      if (event?.type !== "prompt" || event.questions.length === 0) continue;
      return {
        requestId: event.requestId,
        agentId: event.agentId,
        threadId: event.threadId,
        turnId: event.turnId,
        questions: event.questions.slice(0, INPUT_LIMITS.promptQuestions),
        attempt: attemptOf(answerKey("prompt", event.agentId, event.requestId)),
      };
    }
    return null;
  };
  /**
   * The title and the origin of the takeover's tab. The tabs are the active server's, as the dock's.
   * Only the origin goes to the dock: the full address can hold a sign-in token.
   */
  const takeoverPage = (tabId: string): AgentDockTakeoverPage | null => {
    const tab = browserTabs().find((candidate) => candidate.id === tabId);
    if (!tab) return null;
    let origin = "";
    try {
      const parsed = new URL(tab.url).origin;
      if (parsed !== "null") origin = parsed;
    } catch {
      // A tab without a web address shows the host fallback of the card.
    }
    return {
      title: tab.title.slice(0, AGENT_DOCK_LIMITS.pageTitle),
      origin: origin.slice(0, AGENT_DOCK_LIMITS.pageOrigin),
    };
  };
  /** The browser takeover that a thread of the seat waits for, with the vault choice of a password card. */
  const takeoverOf = (seat: AgentDockSeatRef): AgentDockTakeover | null => {
    for (const thread of threadsOf(seat)) {
      const event = pendingPrompts()[attentionKey(thread.agentId, thread.threadId)];
      if (event?.type !== "browser-takeover-requested") continue;
      const { request } = event;
      const name = agentList().find((agent) => agent.id === request.agentId)?.name ?? t("chat.message.agentFallback");
      const vault = request.secret ? browserSecretVault(activeServer()) : undefined;
      return {
        request,
        page: takeoverPage(request.tabId),
        agentName: name.slice(0, INPUT_LIMITS.agentName),
        vault: vault ? { ...vault, server: vault.server?.slice(0, INPUT_LIMITS.agentName) ?? null } : null,
        attempt: attemptOf(answerKey("takeover", request.agentId, request.requestId)),
      };
    }
    return null;
  };

  /* A usage limit holds the agent's queued message: the chat asks where to send it, with the same
     gates as the main chat. On a joined server, the levels that decide Delete of any message decide it.
     The dock does not read a joined server's backup models, so there "Remember" stays in the main
     chat: a save here would replace the order that the host keeps. Channels ask in the main window. */
  const deletesAnyAgentMessage = createAgentMessageDeleteAccess(desktopAgentMessageDeleteAccess(activeServer));
  const remote = () => activeServer()?.kind === "remote";
  const usageLimitAskFor = usageLimitAskFrom({
    available: (agentId) =>
      serverSupportsCapability(activeServer(), "agent-usage-limit-v1") &&
      (!remote() || deletesAnyAgentMessage(agentId)),
    rememberable: () => !remote(),
    usageLimits,
    waited: waitedUsageLimits,
    wait: (agentId, resetsAt) => setWaitedUsageLimits((current) => ({ ...current, [agentId]: resetsAt })),
    modelOptions,
    providers: () => agentStatus().providers,
    limited: (choice) => usageLimitedModels().some((held) => sameAgentModelChoice(held, choice)),
    // Model fields go through the Team API route on a joined server, as in the main chat.
    update: async (agentId, updates) => {
      await updateAgent(agentId, updates);
    },
  });
  const usageLimitAsk = (agentId: string): UsageLimitAskCardProps | undefined => {
    if (!queues()[agentId]?.deliveries.some((delivery) => delivery.status === "queued")) return undefined;
    return usageLimitAskFor(shownAgents().find((agent) => agent.id === agentId));
  };
  const usageLimitOf = (seat: AgentDockSeatRef): AgentDockUsageLimit | null => {
    if (seat.kind !== "agent") return null;
    const ask = usageLimitAsk(seat.id);
    if (!ask) return null;
    return {
      agentId: seat.id,
      provider: ask.provider,
      model: ask.model?.slice(0, AGENT_DOCK_LIMITS.backupModelLabel) ?? null,
      agentName: ask.agentName?.slice(0, INPUT_LIMITS.agentName) ?? null,
      resetsAt: ask.resetsAt === null ? null : Math.max(0, Math.floor(ask.resetsAt)),
      options: ask.options
        .filter((option) => option.key.length > 0 && option.key.length <= AGENT_DOCK_LIMITS.backupModelKey)
        .slice(0, AGENT_DOCK_LIMITS.backupModels)
        .map(
          (option): AgentDockBackupModel => ({
            key: option.key,
            choice: { ...option.choice },
            model: option.model.slice(0, AGENT_DOCK_LIMITS.backupModelLabel),
            account: option.account?.slice(0, AGENT_DOCK_LIMITS.backupModelLabel) ?? null,
            state: option.state,
          }),
        ),
      rememberable: ask.rememberable !== false,
      attempt: attemptOf(answerKey("usage-limit", seat.id, ask.resetsAt ?? "")),
    };
  };

  /** The chat without its messages, which change with each streamed word. */
  const status = (seat: AgentDockSeatRef): Omit<AgentDockChatModel, "messages"> => {
    if (seat.kind === "channel") {
      const summary = shownChannels().find((channel) => channel.id === seat.id);
      return {
        working: (summary?.activeTasks ?? 0) > 0,
        wait: channelWaits()[seat.id]?.reason ?? null,
        approval: approvalOf(seat),
        prompt: promptOf(seat),
        takeover: takeoverOf(seat),
        usageLimit: null,
      };
    }
    const state = agentStates()[seat.id];
    return {
      working: Boolean(workingTurns()[seat.id]),
      wait: state?.kind === "waiting" ? state.reason : null,
      approval: approvalOf(seat),
      prompt: promptOf(seat),
      takeover: takeoverOf(seat),
      usageLimit: usageLimitOf(seat),
    };
  };
  const chat = (seat: AgentDockSeatRef): AgentDockChatModel => {
    if (seat.kind === "agent") return { ...status(seat), messages: agentMessages(seat.id) };
    return { ...status(seat), messages: shownChannelId() === seat.id ? channelMessages() : [] };
  };

  /* The open chat is on screen, so its new answers are read, as in the main window. The dock window is
     on screen when the main window is not, so there the visibility of this page does not count. */
  const readable = () => options.readWhenHidden || document.visibilityState === "visible";
  createEffect(
    () => {
      const seat = options.chatOnly?.shows() === false ? null : openSeat();
      return seat?.kind === "agent"
        ? { agentId: seat.id, latest: latestVisibleAgentMessageId(conversations[seat.id]?.messages) }
        : null;
    },
    (open) => {
      if (!open?.latest || !readable()) return;
      clearRecentReply(open.agentId);
      void markAgentMessagesRead(open.agentId, open.latest, serverId).catch(() => undefined);
    },
  );
  /* A joined server that connects again, as after its restart, sends only the newest reply of each agent.
     The main window reads its open agent's latest page again. Each other agent chat that the dock loaded
     reads its page here, or the messages from the time without a connection stay missing (#11748). A second
     read of the open agent would replace the main window's read, which then keeps its loading state. */
  let connectedSequence: number | undefined;
  createEffect(
    () => {
      const server = activeServer();
      return server?.state === "online" ? server.connectionSequence : undefined;
    },
    (sequence) => {
      if (sequence === undefined || sequence === connectedSequence) return;
      const reconnected = connectedSequence !== undefined;
      connectedSequence = sequence;
      if (!reconnected) return;
      const loaded = untrack(() => {
        const open = openSeat();
        const shown = options.chatOnly
          ? open?.kind === "agent"
            ? [open.id]
            : []
          : seats().flatMap((seat) => (seat.kind === "agent" ? [seat.agent.id] : []));
        return shown.filter((agentId) => agentId !== activeAgentId() && conversations[agentId]?.messages?.length);
      });
      // A failed read keeps the chat as it is; the next change of the agent's chat reads it again.
      for (const agentId of loaded) void loadLatestAgentMessages(agentId).catch(() => undefined);
    },
  );
  /* A channel is read through the newest message of its page, once for each new message. */
  const channelReadThrough = new Map<string, number>();
  createEffect(
    () => {
      const channelId = options.chatOnly?.shows() === false ? null : openChannelId();
      if (!channelId) return null;
      const unread = shownChannels().find((channel) => channel.id === channelId)?.unreadCount ?? 0;
      const page = channelPage(channelId);
      return unread > 0 && page ? { channelId, throughSequence: page.throughSequence } : null;
    },
    (open) => {
      if (!open || !readable()) return;
      if ((channelReadThrough.get(open.channelId) ?? 0) >= open.throughSequence) return;
      channelReadThrough.set(open.channelId, open.throughSequence);
      void channels
        .port()
        .agent.channelCommand({
          type: "read",
          channelId: open.channelId,
          throughSequence: open.throughSequence,
          operationId: crypto.randomUUID(),
        })
        .catch(() => channelReadThrough.delete(open.channelId));
    },
  );

  /* The unread answers of the agents on the dock, temporary seats too, for the finished-work shelf. The shelf hides each one
     after some time; the seat keeps its unread badge. Channels have no results. */
  let firstSeen = new Map<string, number>();
  const results = createMemo((): AgentDockResult[] => {
    if (options.chatOnly || !preference().results) return [];
    /* An answer with no time keeps the time when the dock first saw it, so the presentation stays the same. */
    const seen = new Map<string, number>();
    const seenAt = (id: string) => {
      const at = firstSeen.get(id) ?? Date.now();
      seen.set(id, at);
      return at;
    };
    const all = seats().flatMap((seat) => {
      if (seat.kind !== "agent") return [];
      const conversation = conversations[seat.agent.id];
      const unread = conversation?.read?.unreadCount ?? 0;
      if (unread <= 0 || workingTurns()[seat.agent.id]) return [];
      return unreadAnswers(
        conversation?.messages ?? [],
        unread,
        conversation?.read?.firstUnreadMessageId ?? null,
      ).flatMap((message) => dockResult(seat.agent.id, message, seenAt) ?? []);
    });
    firstSeen = seen;
    return all.sort((a, b) => a.at - b.at).slice(-AGENT_DOCK_LIMITS.results);
  });

  return {
    agents: agentList,
    seats,
    available,
    availableChannels,
    results,
    status,
    chat,
    channelMessages,
    agentMessages,
    openSeat,
    openChat(seat: AgentDockSeatRef | null) {
      setOpenSeat(seat ? { kind: seat.kind, id: seat.id } : null);
      // The main window keeps the latest page of every agent it has opened; another agent loads it here.
      if (seat?.kind === "agent" && !conversations[seat.id]?.messages?.length) void loadLatestAgentMessages(seat.id);
    },
    /**
     * The thread tab that the main window opens for an agent of the dock. When the seat's badge comes
     * only from new replies in side threads, the dock chat cannot show them, so the main window opens
     * the newest of those threads. Its tab reads the replies, and the badge goes. Otherwise the agent
     * opens as before.
     */
    mainTabOf(agentId: string): string | undefined {
      const state = agentStates()[agentId];
      if (state?.kind !== "unread" || state.count > 0) return undefined;
      let newest: { id: string; updatedAt: string } | undefined;
      for (const task of agentTasks.snapshot(agentId)?.tasks ?? []) {
        if (agentTasks.unreadCount(task) > 0 && (!newest || task.updatedAt > newest.updatedAt)) newest = task;
      }
      return newest?.id;
    },
    add(seat: AgentDockSeatRef) {
      if (!seated(seat)) saveSeats([...seatRefs(), { kind: seat.kind, id: seat.id }]);
    },
    remove(seat: AgentDockSeatRef) {
      saveSeats(seatRefs().filter((item) => item.kind !== seat.kind || item.id !== seat.id));
    },
    /* The saved list also keeps seats that the dock does not show now, so the seat goes before its
       neighbour and not to an index. A temporary seat that the user moves goes on the dock. A seat put
       before a temporary seat goes to the end of the user's seats. */
    move(seat: AgentDockSeatRef, before: AgentDockSeatRef | null) {
      if (!seated(seat) && !temporaryRefs().some((item) => item.kind === seat.kind && item.id === seat.id)) return;
      const others = seatRefs().filter((item) => item.kind !== seat.kind || item.id !== seat.id);
      const index = before ? others.findIndex((item) => item.kind === before.kind && item.id === before.id) : -1;
      const moved = { kind: seat.kind, id: seat.id };
      saveSeats(index < 0 ? [...others, moved] : [...others.slice(0, index), moved, ...others.slice(index)]);
    },
    /**
     * Answers an approval that waits, the same answer as in the main window. A failure writes its error
     * in the agent's chat, and the card shows its buttons again.
     */
    async respondToApproval(
      agentId: string,
      requestId: string | number,
      decision: "accept" | "decline",
    ): Promise<boolean> {
      const done = await respondToApprovalRequest(agentId, requestId, decision);
      if (!done) failed(answerKey("approval", agentId, requestId));
      return done;
    },
    /**
     * Answers a question, the same answer as in the main window. The dock shows no resolution, so the
     * question leaves the agent's chat as soon as the answer went.
     */
    async answerPrompt(
      agentId: string,
      threadId: string | null,
      requestId: string | number,
      answers: Record<string, string[]>,
    ): Promise<boolean> {
      const event = pendingPrompts()[attentionKey(agentId, threadId)];
      const turnId = event?.type === "prompt" ? event.turnId : null;
      const done = await answerPromptRequest(agentId, threadId, requestId, answers);
      if (!done) failed(answerKey("prompt", agentId, requestId));
      else if (turnId !== null && !disposed) presentPromptResolution(agentId, turnId, requestId);
      return done;
    },
    /** Ends a browser takeover. A failure writes its error in the agent's chat. */
    async respondToTakeover(
      agentId: string,
      threadId: string | null,
      requestId: string | number,
      decision: "complete" | "cancel",
    ): Promise<boolean> {
      const done = await respondToBrowserTakeoverRequest(agentId, threadId, requestId, decision);
      if (!done) failed(answerKey("takeover", agentId, requestId));
      return done;
    },
    /** Moves the held message of the agent to another model. A failure rejects. */
    async sendOnBackup(agentId: string, optionKey: string, remember: boolean): Promise<void> {
      const ask = usageLimitAsk(agentId);
      const option = ask?.options.find((item) => item.key === optionKey);
      if (!ask || !option) throw new Error(t("chat.usageLimit.failed"));
      await ask.onSend(option, remember && ask.rememberable !== false);
    },
    /** Lets the message wait for the reset. */
    waitForReset(agentId: string): void {
      usageLimitAsk(agentId)?.onWait();
    },
    /**
     * Marks the failed send of a usage-limit card of the dock window, so the card shows again. That card
     * cannot show the error, so the error goes in the agent's chat, as for the other answers.
     */
    failBackupSend(agentId: string, error: unknown): void {
      if (!disposed) appendUiError(agentId, error, t("chat.usageLimit.failed"), serverId);
      failed(answerKey("usage-limit", agentId, usageLimitAsk(agentId)?.resetsAt ?? ""));
    },
    /** The same send as in the channel view of the main window. A retry keeps the operation of the failed send. */
    async sendToChannel(channelId: string, text: string): Promise<AgentDockSendResult> {
      const sequenceBefore = channelPage(channelId)?.throughSequence ?? 0;
      const operationId =
        failedSend && failedSend.channelId === channelId && failedSend.text === text
          ? failedSend.operationId
          : crypto.randomUUID();
      failedSend = { channelId, text, operationId };
      try {
        const after = await channels.send({
          type: "send",
          operationId,
          channelId,
          text,
          // A message that opens with a member is addressed to that member.
          recipientAgentId: leadingAddress(text).mentions[0]?.id ?? null,
          replyToMessageId: null,
          attachmentDraftIds: [],
        });
        if (!disposed && openChannelId() === channelId && channels.state.page?.channel.id !== channelId)
          setReadPage(after);
        const messageId = sentChannelMessageId(after, sequenceBefore, text, isOwnSender);
        if (!messageId) return { error: t("channel.error.action") };
        failedSend = null;
        return { messageId };
      } catch (error) {
        return { error: errorMessage(error, t("channel.error.action")) };
      }
    },
  };
}

export type ServerDock = ReturnType<typeof createServerDock>;

/** Does an answer that the user gave in the dock window or in the Quick Chat window. */
export function performDockAnswer(dock: ServerDock, action: DockAnswerAction): void {
  switch (action.type) {
    case "respond-approval":
      void dock.respondToApproval(action.agentId, action.requestId, action.decision);
      return;
    case "answer-prompt":
      void dock.answerPrompt(action.agentId, action.threadId, action.requestId, action.answers);
      return;
    case "respond-takeover":
      void dock.respondToTakeover(action.agentId, action.threadId, action.requestId, action.decision);
      return;
    case "usage-limit-send":
      void dock
        .sendOnBackup(action.agentId, action.optionKey, action.remember)
        .catch((error: unknown) => dock.failBackupSend(action.agentId, error));
      return;
    case "usage-limit-wait":
      dock.waitForReset(action.agentId);
      return;
  }
}

/** The channel fields of a seat. The members are kept in channel order. */
function dockChannel(channel: ChannelSummary): AgentDockUiChannel {
  return {
    id: channel.id,
    name: channel.name,
    title: channel.title,
    members: channel.members,
    icon: channel.icon ?? null,
    imageUrl: channel.imageUrl ?? null,
  };
}

/** A seat state that asks for the user: a new message, or a wait for an answer or an approval. */
function callsForUser(state: SidebarAgentState | undefined): boolean {
  return state?.kind === "waiting" || state?.kind === "unread" || state?.kind === "responded";
}

/** One key for each request of an agent. */
function answerKey(kind: string, agentId: string, requestId: string | number): string {
  return JSON.stringify([kind, agentId, String(requestId)]);
}

/**
 * The rows of a dock chat. A turn that ends on a tool call has no answer: its text stays in the turn's
 * steps, which the dock does not show, so the chat showed only the reader's messages (#12030). Such a
 * turn shows its last note to the reader as its answer, at the time of the note, as the main chat
 * places it. A turn in `running` waits until it ends, so a note does not show and then go when the
 * answer comes.
 */
function withStepAnswers(
  messages: readonly AgentMessage[],
  running: ReadonlySet<string>,
  provider: (row: AgentMessage) => AgentProviderRef | undefined,
): AgentMessage[] {
  const answered = new Set<string>();
  for (const message of messages)
    if (message.turnId && message.author === "agent" && isDockMessage(message)) answered.add(message.turnId);
  const notes: AgentMessage[][] = [];
  const rows = messages.flatMap((message) => {
    const turnId = message.turnId;
    if (message.kind !== "thinking" || message.streaming || !turnId || answered.has(turnId) || running.has(turnId))
      return [message];
    const note = stepNote(message, provider);
    if (!note) return [message];
    if (!note.createdAt) return [note];
    notes.push([note]);
    return [];
  });
  return notes.length > 0 ? placeTurnRowsByTime(rows, notes) : rows;
}

/** The note of each steps row. A row keeps its note while its steps stay, so the chat does not draw it again. */
const stepNotes = new WeakMap<AgentMessage, { count: number; note: AgentMessage | undefined }>();
function stepNote(
  steps: AgentMessage,
  provider: (row: AgentMessage) => AgentProviderRef | undefined,
): AgentMessage | undefined {
  const count = steps.items?.length ?? 0;
  const known = stepNotes.get(steps);
  if (known?.count === count) return known.note;
  const note = narrationRows(steps, provider(steps)).at(-1);
  stepNotes.set(steps, { count, note });
  return note;
}

/** The unread agent answers: from the first unread message, or the last `count` messages. */
function unreadAnswers(messages: readonly AgentMessage[], count: number, firstUnreadId: string | null): AgentMessage[] {
  const first = firstUnreadId === null ? -1 : messages.findIndex((message) => message.id === firstUnreadId);
  const unread = first >= 0 ? messages.slice(first) : messages.slice(-count);
  return unread.filter(
    (message) => message.author === "agent" && isDockMessage(message) && message.kind !== "error" && !message.streaming,
  );
}

const RESULT_LABEL = 120;
/** A Markdown block marker at the start of a line: a heading, a quote, or a list item. */
const BLOCK_MARKER = /^(#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/;

/** A plain copy of one answer for the shelf: its first file, or else its first line of text. */
function dockResult(
  agentId: string,
  message: AgentMessage,
  seenAt: (messageId: string) => number,
): AgentDockResult | null {
  const file = (message.attachments ?? []).find(isAttachmentSummary);
  const line = message.body
    .split("\n")
    .map((text) => markdownPlainText(text.trim().replace(BLOCK_MARKER, "")).trim())
    .find((text) => text.length > 0);
  const label = (file?.name ?? line ?? "").slice(0, Math.min(RESULT_LABEL, AGENT_DOCK_LIMITS.resultLabel));
  if (!label) return null;
  const at = message.createdAt ? Date.parse(message.createdAt) : Number.NaN;
  return {
    id: message.id.slice(0, INPUT_LIMITS.identifier),
    agentId,
    kind: file ? "file" : "message",
    label,
    at: Number.isFinite(at) && at >= 0 ? at : seenAt(message.id),
  };
}
