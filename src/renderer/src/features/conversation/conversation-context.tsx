import {
  type AgentEvent,
  type AgentRuntimeSnapshot,
  CONVERSATION_SNAPSHOT_MESSAGE_LIMIT,
  type ConversationPage,
  type ConversationPageAnchor,
  type ConversationPageInfo,
  type ConversationReadState,
  type ConversationSnapshot,
  openExchangesOutside,
} from "@pokebots/contracts/ipc";
import { THREAD_MESSAGE_SEARCH_PAGE_LIMIT } from "@pokebots/contracts/team-protocol/thread-message-search-v1";
import { cleanAgentMessageText } from "@pokebots/team-client/agent-message-text";
import { settledPreview } from "@pokebots/team-client/conversation-preview";
import type { AgentMessage, ComposerThreadMessageMatch } from "@pokebots/ui/data";
import { currentText } from "@pokebots/ui/text";
import { createEffect, createMemo, createSignal, createStore, onCleanup, untrack } from "solid-js";
import { noteAgentRequest } from "../../agent-requests";
import { desktopAnalytics } from "../../analytics";
import {
  agentMessagesEqual,
  collectThreadMessageMatches,
  formatMessageTime,
  inPreview,
  retainThinkingMessages,
  toAgentMessage,
  toAgentMessages,
} from "../../app-message-projection";
import { createStoredMessage, updateStored } from "../../app-stored-values";
import { usePlatform } from "../../platform";
import { createScopeGuard } from "../../scope-lifetime";
import { createSimpleContext } from "../../simple-context";
import { useTurns } from "../../turns";
import { isConnectionDrop, useUiErrors } from "../../ui-errors";
import { noteChatContent, noteChatOpenFailed } from "../../visible-timing";
import { useAuth } from "../account/account-context";
import { useAgentTasks } from "../agent-tasks/agent-tasks-context";
import { useAgentReadTracking } from "../agents/agent-read-tracking";
import { appendLatestRuntimeMessages, attentionKey } from "../agents/agent-runtime-snapshot";
import { useAgents } from "../agents/agents-context";
import { useChannels } from "../channels/channels-context";
import { useAllMachines } from "../servers/all-machines-context";
import { useServers } from "../servers/servers-context";
import { notifyTeamTyping } from "../team/team-typing";
import { useWindowPage } from "../window/window-page-context";
import { takeAttachmentKinds } from "./attachment-analytics";
import {
  agentConversationKey,
  agentMessageKey,
  deleteAgentMessageBodies,
  messagePromptRequestKey,
  promptRequestKey,
} from "./conversation-keys";
import { mergeConversationPage, missingReplyOriginals, windowedSnapshotMessages } from "./conversation-merge";
import { conversationPort } from "./conversation-port";
import {
  decideAgentAutoRead,
  latestIncomingConversationMessage,
  latestVisibleAgentMessageId,
  preserveKnownAgentUnread,
  readStateForMessages,
  retainedAutoReadState,
} from "./conversation-read-state";
import type { ConversationMessagePins, SendMessageResult } from "./conversation-types";
import { useDirectMessages } from "./direct-messages-context";
import { noteAgentMessageSent } from "./github-star-prompt";
import { noteSocialFollowMessageSent } from "./social-follow-prompt";

type ConversationDeltaEvent = Extract<AgentEvent, { type: "conversation-delta" }>;

const LATEST_PAGE_SIZE = 50;
/**
 * How much of a snapshot an agent that is not open converts. Commentary of one turn becomes one
 * message and queued messages none, so a page needs more than a page of the thread.
 */
const INACTIVE_SNAPSHOT_TAIL = LATEST_PAGE_SIZE * 4;

function trimToLatestPage(conversation: ConversationState): void {
  if (conversation.messages.length <= LATEST_PAGE_SIZE) return;
  const kept = conversation.messages.slice(-LATEST_PAGE_SIZE);
  const removedById = new Map(
    conversation.messages.slice(0, -LATEST_PAGE_SIZE).map((message) => [message.id, message]),
  );
  // A kept reply keeps the quote of an original that the trim removes, as a page from the host gives it.
  const references: Record<string, AgentMessage> = {};
  for (const message of kept) {
    const originalId = message.replyToMessageId;
    const original = originalId ? (removedById.get(originalId) ?? conversation.references?.[originalId]) : undefined;
    if (originalId && original) references[originalId] = original;
  }
  conversation.messages = kept;
  conversation.references = references;
  conversation.page = { hasOlder: true, olderCursor: null };
}

/** A chat with no cursor of its own for its older messages: it has no page yet, or it was trimmed. */
function lacksOlderCursor(page: ConversationPageInfo | undefined): boolean {
  return !page || (page.hasOlder && !page.olderCursor);
}

/** The originals that a page's replies quote, as the chat shows them. */
function pageReferences(page: ConversationPage): Record<string, AgentMessage> {
  return Object.fromEntries(
    Object.entries(page.references).map(([id, message]) => [id, toAgentMessage(message, page.agentId)]),
  );
}

interface ConversationState {
  messages: AgentMessage[];
  loaded?: boolean;
  loading?: boolean;
  loadError?: string | null;
  revision?: number;
  page?: ConversationPageInfo;
  windowMode?: "latest" | "around";
  references?: Record<string, AgentMessage>;
  /** The originals that a host page says are deleted, by id. */
  missingReferences?: Record<string, true>;
  olderLoading?: boolean;
  olderError?: string | null;
  read?: ConversationReadState | undefined;
  recentReply?: boolean;
}

/**
 * The streamed events that one chat keeps while its saved copy shows. A live page on a bad link takes
 * some seconds, and an agent sends some tens of events in a second.
 */
const HELD_DELTA_LIMIT = 2_000;

/** The saved copy or the small preview of a joined server's chat, which the chat shows until its live page comes. */
interface SavedChat {
  messages: AgentMessage[];
  references: Record<string, AgentMessage>;
  missingReferences: Record<string, true>;
  page: ConversationPageInfo;
}

/**
 * Owns each agent's transcript, page window, read state, and reply indicators
 * inside the existing keyed server scope. Other domains use commands to apply
 * or remove a conversation. Turn and prompt updates stay in these commands
 * because they must agree with the transcript that resolved them.
 *
 * Reads are serialized per conversation. Only the matching automatic read can
 * replace its optimistic state. A failed read leaves a retry marker.
 * The three read-tracking collections belong to `agent-read-tracking.tsx`:
 * their server-qualified requests and retry markers must survive a server
 * switch. Page requests and cached conversation records end with this scope.
 */
const Conversation = createSimpleContext({
  name: "Conversation",
  init: () => {
    const windowPage = useWindowPage();
    const { appFocused, chatWindow } = usePlatform();
    const { activeServerId, activeServer } = useServers();
    const { agentChatsToMarkRead, agentChatsToRetryRead, autoReadAgentMessages } = useAgentReadTracking();
    const scopeIsCurrent = createScopeGuard();
    const agentTasks = useAgentTasks();
    const { activeDirectMemberId } = useDirectMessages();
    const channels = useChannels();
    const {
      activeAgent,
      activeAgentId,
      agentList,
      ownsAgent,
      agentStatus,
      agentChatOpenRevision,
      setAgentChatOpenRevision,
      appendUiError,
      analyticsAgentProperties,
      agentSetupOpen,
      explicitlyOpenedAgentChatId,
      uiErrors,
      setUiErrors,
    } = useAgents();
    const {
      completedTurnByAgent,
      pendingPrompts,
      setPendingPrompts,
      presentedPromptResolutions,
      setPresentedPromptResolutions,
      submittedPromptRequests,
      setSubmittedPromptRequests,
      setActiveTurns,
      setTurnProgress,
    } = useTurns();
    const { clearUiErrors } = useUiErrors();
    const { centralAuth } = useAuth();
    const signedInAccount = createMemo(() => {
      const auth = centralAuth();
      return auth.status === "signed_in" ? auth.user.id : null;
    });
    // A read fails while no one is signed in. After a sign-in, its error no longer holds (#9796).
    createEffect(signedInAccount, (account, previous) => {
      if (account && previous !== undefined && account !== previous)
        clearUiErrors(currentText().t("chat.errorStatus.readState"));
    });

    const allMachines = useAllMachines();
    const scopeServerId = untrack(activeServerId);
    const previousReads = untrack(() => allMachines.sidebarEntry(scopeServerId)?.reads ?? {});
    const [conversations, writeConversations] = createStore<Record<string, ConversationState>>(
      Object.fromEntries(Object.entries(previousReads).map(([id, read]) => [id, { messages: [], read }])),
    );
    const rawAgentMessageBodies = new Map<string, string>();
    /** The streamed text that arrived since the last frame, in arrival order. */
    let queuedDeltas: ConversationDeltaEvent[] = [];
    let cancelDeltaFrame: (() => void) | undefined;

    /**
     * The saved chats on show. They are apart from `conversations`, so no revision, read mark, unread
     * count, sidebar row or notice ever takes old text for live text.
     */
    const savedChats = new Map<string, SavedChat>();
    const [shownSavedChats, setShownSavedChats] = createSignal<ReadonlyMap<string, SavedChat>>(new Map());
    /**
     * The chats with a page or a snapshot of the host. A chat with streamed text only is `loaded` too, but
     * it holds one message, so an agent at work still shows its saved chat. A store write shows only after
     * the next flush, so this holds them now.
     */
    const liveChats = new Set<string>();
    const savedChatReads = new Map<string, symbol>();
    const previewReads = new Set<string>();
    /** Text that streamed while a saved chat showed. It applies after the live page that it follows. */
    const heldDeltas = new Map<string, ConversationDeltaEvent[]>();
    /** The chats that lost held text at `HELD_DELTA_LIMIT`. The live page reads once more for them. */
    const droppedDeltas = new Set<string>();

    /**
     * Shows the copy that this computer keeps of a joined server's chat, also while the server is offline.
     * This computer's own chats come from its database at once and have no copy. The web client keeps no
     * chats, and the phone has a cache of its own, so neither of them uses this.
     */
    function showSavedChat(agentId: string, serverId: string): void {
      if (liveChats.has(agentId) || savedChats.has(agentId) || savedChatReads.has(agentId)) return;
      const read = Symbol();
      savedChatReads.set(agentId, read);
      void conversationPort()
        .agent.readSavedConversationPage({ agentId }, serverId)
        .then((page) => {
          if (!scopeIsCurrent() || savedChatReads.get(agentId) !== read) return;
          savedChatReads.delete(agentId);
          if (page) showUntilLive(agentId, page);
        })
        // Without a copy, the chat shows its loading screen as before.
        .catch(() => {
          if (savedChatReads.get(agentId) === read) savedChatReads.delete(agentId);
        });
    }

    function showUntilLive(agentId: string, page: ConversationPage): void {
      if (page.messages.length === 0 || liveChats.has(agentId)) return;
      const { preview } = page;
      savedChats.set(agentId, {
        messages: toAgentMessages(page.messages, agentId).map((message) =>
          createStoredMessage({ ...(preview ? inPreview(message, preview) : message), animate: false }),
        ),
        references: pageReferences(page),
        missingReferences: missingReplyOriginals(page),
        page: page.pageInfo,
      });
      setShownSavedChats(new Map(savedChats));
      noteChatContent(agentId, page.messages, "kept");
    }

    /**
     * Shows the newest messages of a chat that this computer has no copy of, while its full page loads.
     * Main asks the server for them, and gives null when there is a copy.
     */
    function showPreview(agentId: string, serverId: string): void {
      if (liveChats.has(agentId) || savedChats.has(agentId) || previewReads.has(agentId)) return;
      previewReads.add(agentId);
      void settledPreview(() => conversationPort().agent.readConversationPreview(agentId, serverId)).then((page) => {
        previewReads.delete(agentId);
        if (page && scopeIsCurrent() && !savedChats.has(agentId)) showUntilLive(agentId, page);
      });
    }

    /** Takes the saved copy off the chat. A read of the copy in progress shows nothing. */
    function forgetSavedChat(agentId: string): void {
      savedChatReads.delete(agentId);
      if (savedChats.delete(agentId)) setShownSavedChats(new Map(savedChats));
    }

    /**
     * The live read failed. Main drops the copy when the host says that the chat is gone, and keeps it
     * for a failure of the network. So the chat shows its copy only while main still has one.
     */
    function recheckSavedChat(agentId: string, serverId: string): void {
      const shown = savedChats.get(agentId);
      if (!shown) return;
      void conversationPort()
        .agent.readSavedConversationPage({ agentId }, serverId)
        .then((page) => {
          if (!page && scopeIsCurrent() && savedChats.get(agentId) === shown) showLiveChatOnly(agentId);
        })
        .catch(() => undefined);
    }

    /** The copy goes, and the chat shows what it has of the host, with the text that waited. */
    function showLiveChatOnly(agentId: string): void {
      forgetSavedChat(agentId);
      releaseHeldDeltas(agentId);
    }

    function releaseHeldDeltas(agentId: string, liveRevision = -1): void {
      // The revision of the page that came now shows in the store only after the next flush, so the
      // text that the page holds already is dropped here.
      const held = heldDeltas.get(agentId)?.filter((event) => event.revision > liveRevision);
      heldDeltas.delete(agentId);
      if (!held?.length) return;
      queuedDeltas = [...held, ...queuedDeltas];
      cancelDeltaFrame ??= onNextFrame(flushConversationDeltas);
    }

    /** A page or a snapshot of a chat is in place: it replaces the saved copy, and the text that waited follows it. */
    function noteLiveChat(agentId: string, revision: number): void {
      if (liveChats.has(agentId)) return;
      liveChats.add(agentId);
      forgetSavedChat(agentId);
      releaseHeldDeltas(agentId, revision);
      if (droppedDeltas.delete(agentId)) setAgentChatOpenRevision((current) => current + 1);
    }

    /** Each change of the conversations applies the queued text first, so the changes keep their order. */
    function setConversations(update: (current: Record<string, ConversationState>) => void): void {
      flushConversationDeltas();
      writeConversations(update);
    }

    function updateConversation(agentId: string, update: (conversation: ConversationState) => void): void {
      setConversations((current) => {
        current[agentId] ??= { messages: [] };
        update(current[agentId]);
      });
    }

    const { startSending } = useTurns();

    // These maps are read projections for the sidebar and Dynamic Island.
    const unreadReplies = createMemo(() =>
      Object.fromEntries(
        Object.entries(conversations).map(([id, conversation]) => [id, conversation.read?.unreadCount ?? 0]),
      ),
    );
    /** The unread replies of each agent's own chat and of its open side threads. */
    const agentUnreadReplies = createMemo(() => {
      const counts = { ...unreadReplies() };
      for (const [id, count] of Object.entries(agentTasks.unreadTotals())) counts[id] = (counts[id] ?? 0) + count;
      return counts;
    });
    const recentReplies = createMemo(() =>
      Object.fromEntries(
        Object.entries(conversations).map(([id, conversation]) => [id, conversation.recentReply === true]),
      ),
    );

    const pendingConversationSnapshots = new Map<string, ConversationSnapshot>();
    const agentChatsRetriedOnOpen = new Set<string>();
    const conversationPageRequests = new Map<string, number>();
    const conversationReadOperations = new Map<string, Promise<void>>();
    /** The chats that the user marked unread. They stay unread until the user opens them again. */
    const heldUnreadAgentChats = new Set<string>();

    let cancelConversationFrame: (() => void) | undefined;

    /**
     * Runs `run` at the next frame. A hidden or minimized window gets no frames, but the agent dock above
     * other apps shows these chats, so there a timer runs it.
     */
    function onNextFrame(run: () => void): () => void {
      if (document.visibilityState === "hidden") {
        const timer = setTimeout(run);
        return () => clearTimeout(timer);
      }
      const frame = requestAnimationFrame(run);
      return () => cancelAnimationFrame(frame);
    }

    /** The key of the wait in an agent's own chat: the conversations here are those chats. */
    function ownChatAttentionKey(agentId: string): string {
      const agent = agentList().find((candidate) => candidate.id === agentId);
      return attentionKey(agentId, agent?.threadId ?? null);
    }

    /** The saved copy that an agent's chat shows now. Undefined once the chat has a live page. */
    function savedChat(agentId: string): SavedChat | undefined {
      return shownSavedChats().get(agentId);
    }

    const activeMessages = createMemo(() => {
      const agent = activeAgent();
      if (!agent) return [];
      const prompt = pendingPrompts()[attentionKey(agent.id, agent.threadId)];
      const requestKey = prompt?.type === "prompt" ? promptRequestKey(prompt.turnId, prompt.requestId) : null;
      const chat = savedChat(agent.id) ?? conversations[agent.id];
      const messages = (chat?.messages ?? []).filter(
        (message) =>
          message.questionPrompt?.resolution !== null &&
          (!requestKey || messagePromptRequestKey(message) !== requestKey),
      );
      return [...messages, ...(uiErrors()[agentConversationKey(activeServerId(), agent.id)] ?? [])];
    });

    // The agent on show, which a saved roster names before the server gives its own. The effect below
    // waits for the server, and this one does not.
    createEffect(
      createMemo(() => {
        const agentId = activeServer()?.kind === "remote" && signedInAccount() ? activeAgent()?.id : undefined;
        return agentId ?? null;
      }),
      (agentId) => {
        if (agentId) showSavedChat(agentId, untrack(activeServerId));
      },
    );

    createEffect(
      () => ({
        agentId: activeAgentId(),
        agentPhase: agentStatus().phase,
        openRevision: agentChatOpenRevision(),
        serverState: activeServer()?.state,
        sequence: activeServer()?.connectionSequence,
        // A read that failed before a sign-in reads again after it.
        account: signedInAccount(),
      }),
      (next, previous) => {
        // Each provider status update gives a new source, also when these values do not change. A read
        // of the latest page replaces the older pages that the reader scrolled up to load.
        if (
          previous &&
          next.account === previous.account &&
          next.agentId === previous.agentId &&
          next.agentPhase === previous.agentPhase &&
          next.openRevision === previous.openRevision &&
          next.serverState === previous.serverState &&
          next.sequence === previous.sequence
        ) {
          return;
        }
        const { agentId } = next;
        if (!agentId) return;
        const serverId = scopeServerId;
        if (!ownsAgent(agentId, serverId)) return;
        const trackingKey = agentConversationKey(serverId, agentId);
        const pageRequest = (conversationPageRequests.get(agentId) ?? 0) + 1;
        conversationPageRequests.set(agentId, pageRequest);
        const server = untrack(activeServer);
        const kept = untrack(() => conversations[agentId]?.messages);
        if (kept?.length && liveChats.has(agentId)) noteChatContent(agentId, kept, "kept");
        else if (savedChats.has(agentId)) noteChatContent(agentId, savedChats.get(agentId)?.messages ?? [], "kept");
        if (server?.kind === "remote" && server.state !== "online") return;
        updateConversation(agentId, (conversation) => {
          conversation.loading = true;
          conversation.loadError = null;
        });
        if (server?.kind === "remote") showPreview(agentId, serverId);
        // The person waits for this chat: the thread lists of the other agents wait for it.
        void agentTasks
          .foregroundRead(
            conversationPort().agent.readConversationPage({ agentId, anchor: { type: "latest" }, limit: 50 }, serverId),
          )
          .then((page) => {
            if (!ownsAgent(agentId, serverId) || conversationPageRequests.get(agentId) !== pageRequest) return;
            if (page.agentId !== agentId) throw new Error(currentText().t("server.settings.unavailable"));
            updateConversation(agentId, (conversation) => {
              conversation.loading = false;
            });
            const pageApplied = applyConversationPage(page, "replace", "latest");
            // A page that did not apply is older than the stream, which the chat then shows.
            noteChatContent(agentId, page.messages, "fresh");
            if (!pageApplied) {
              if (agentChatsToMarkRead.has(trackingKey) || savedChats.has(agentId)) {
                if (!agentChatsRetriedOnOpen.has(agentId)) {
                  agentChatsRetriedOnOpen.add(agentId);
                  setAgentChatOpenRevision((current) => current + 1);
                } else {
                  // The stream is ahead of each page, so the chat shows the stream and not older text.
                  showLiveChatOnly(agentId);
                  if (agentChatsToMarkRead.delete(trackingKey)) markLatestVisibleAgentMessageRead(agentId, serverId);
                }
              }
              return;
            }
            agentChatsRetriedOnOpen.delete(agentId);
            const markReadOnOpen = agentChatsToMarkRead.delete(trackingKey);
            if (markReadOnOpen && (page.readState?.unreadCount ?? 0) > 0) {
              void markAgentMessagesRead(agentId, page.messages.at(-1)?.id ?? null, serverId).catch((error) =>
                reportAutomaticReadFailure(agentId, error, serverId),
              );
            } else if (
              agentChatsToRetryRead.has(trackingKey) &&
              (page.readState?.unreadCount ?? 0) > 0 &&
              // A reply that came while the window was hidden stays unread.
              isAgentChatReadable(agentId)
            ) {
              const latestIncomingMessage = latestIncomingConversationMessage(page.messages);
              if (latestIncomingMessage) autoMarkAgentMessageRead(agentId, latestIncomingMessage.id);
            }
          })
          .catch(() => {
            if (!ownsAgent(agentId, serverId) || conversationPageRequests.get(agentId) !== pageRequest) return;
            updateConversation(agentId, (conversation) => {
              conversation.loading = false;
              conversation.loadError = currentText().t("server.connection.conversationFailed");
            });
            noteChatOpenFailed(agentId);
            // The user sees only the saved copy, so nothing is read yet. The next page that loads marks the chat.
            if (savedChats.has(agentId)) {
              recheckSavedChat(agentId, serverId);
              return;
            }
            if (agentChatsToMarkRead.delete(trackingKey)) markLatestVisibleAgentMessageRead(agentId, serverId);
          });
      },
    );

    function initializeConversation(agentId: string): void {
      updateConversation(agentId, (conversation) => {
        conversation.loaded = true;
      });
      noteLiveChat(agentId, -1);
    }

    function removeConversation(agentId: string): void {
      setConversations((current) => {
        delete current[agentId];
      });
      forgetSavedChat(agentId);
      liveChats.delete(agentId);
      heldDeltas.delete(agentId);
      droppedDeltas.delete(agentId);
      deleteAgentMessageBodies(rawAgentMessageBodies, agentId);
      pendingConversationSnapshots.delete(agentId);
      conversationPageRequests.delete(agentId);
      agentChatsRetriedOnOpen.delete(agentId);
    }

    // The snapshot text is a preview capped at `AGENT_RUNTIME_TEXT_LIMIT`. It does not replace the
    // raw body of a streamed message: the next delta would append to the preview, not to the text.
    // Main adds text to a message before it sends the buffered delta, so the preview can hold text
    // that the first delta also holds. A message added from the preview starts with an empty raw body.
    // A window around an old message, from a search, does not reach the end of the thread: the
    // preview would show there as a cut copy below older messages (#11539). Its snapshot does not
    // add new messages either; "Scroll to latest message" loads them.
    function applyRuntimeMessages(messages: AgentRuntimeSnapshot["latestMessages"]): void {
      // The draft includes pending page writes from this event batch. Outside
      // the setter, store keys can precede their committed conversation values.
      setConversations((current) => {
        // Most snapshots repeat messages that are loaded. Only a new message, or an agent that is not
        // open and holds more than a page, has work.
        const pending = messages.filter((message) => {
          if (current[message.agentId]?.windowMode === "around") return false;
          const loaded = current[message.agentId]?.messages;
          if (!loaded?.some((candidate) => candidate.id === message.id)) return true;
          return message.agentId !== activeAgentId() && loaded.length > LATEST_PAGE_SIZE;
        });
        if (pending.length === 0) return;
        const agentIds = new Set(pending.map((message) => message.agentId));
        const currentMessages: Record<string, ConversationState["messages"]> = {};
        for (const agentId of agentIds) {
          const loaded = current[agentId]?.messages;
          if (loaded) currentMessages[agentId] = loaded;
        }
        const next = appendLatestRuntimeMessages(currentMessages, pending);
        for (const message of pending) {
          if (currentMessages[message.agentId]?.some((candidate) => candidate.id === message.id)) continue;
          if (!next[message.agentId]?.some((candidate) => candidate.id === message.id)) continue;
          rawAgentMessageBodies.set(agentMessageKey(message.agentId, message.id), "");
        }
        for (const agentId of agentIds) {
          current[agentId] ??= { messages: [] };
          current[agentId].messages = next[agentId] ?? [];
          if (agentId !== activeAgentId()) trimToLatestPage(current[agentId]);
        }
      });
    }

    function applyConversationReads(reads: Record<string, ConversationReadState>): void {
      allMachines.rememberReads(scopeServerId, reads);
      setConversations((current) => {
        for (const [agentId, conversation] of Object.entries(current)) {
          const read = reads[agentId];
          if (read === undefined) delete conversation.read;
          else conversation.read = read;
        }
        for (const [agentId, read] of Object.entries(reads)) {
          current[agentId] ??= { messages: [] };
          current[agentId].read = read;
        }
      });
    }

    function applyConversationReadState(agentId: string, state: ConversationReadState): void {
      allMachines.rememberRead(scopeServerId, agentId, state);
      updateConversation(agentId, (conversation) => {
        conversation.read = state;
      });
    }

    function requestConversationRead(agentId: string, explicit = false): void {
      const trackingKey = agentConversationKey(activeServerId(), agentId);
      // Only an open of the chat ends Mark unread: focus does not, and neither does a new message.
      if (explicit) heldUnreadAgentChats.delete(trackingKey);
      else if (heldUnreadAgentChats.has(trackingKey)) return;
      if (explicit) autoReadAgentMessages.delete(trackingKey);
      agentChatsToMarkRead.add(trackingKey);
      agentChatsRetriedOnOpen.delete(agentId);
      setAgentChatOpenRevision((current) => current + 1);
    }

    function clearRecentReplies(): void {
      setConversations((current) => {
        for (const conversation of Object.values(current)) conversation.recentReply = false;
      });
    }

    function scheduleConversation(snapshot: ConversationSnapshot) {
      flushConversationDeltas();
      const agentId = snapshot.agentId;
      const appliedRevision = conversations[agentId]?.revision ?? -1;
      const pending = pendingConversationSnapshots.get(agentId);
      const pendingRevision = pending?.revision ?? -1;
      if (snapshot.revision < Math.max(appliedRevision, pendingRevision)) return;
      for (const message of snapshot.messages) {
        const key = agentMessageKey(agentId, message.id);
        if (message.author !== "user" && message.status === "streaming") rawAgentMessageBodies.set(key, message.text);
        else rawAgentMessageBodies.delete(key);
      }
      pendingConversationSnapshots.set(agentId, snapshot);
      cancelConversationFrame ??= onNextFrame(applyPendingConversations);
    }

    function applyPendingConversations(): void {
      cancelConversationFrame?.();
      cancelConversationFrame = undefined;
      // Text that came after a snapshot applies that snapshot first.
      flushConversationDeltas();
      const snapshots = [...pendingConversationSnapshots.values()];
      pendingConversationSnapshots.clear();
      for (const pendingSnapshot of snapshots) {
        applyConversation(pendingSnapshot, isAgentChatReadable(pendingSnapshot.agentId));
      }
    }

    // A rail page, such as Usage or Settings, covers the workspace content, so the chat under it is not the
    // pane the user is looking at. Both readers of this predicate use it to decide whether a
    // message may be marked read, and a message read behind the page was never seen.
    //
    // An open channel is the same case: `WorkspaceShell` keeps the agent selected under it, so a
    // reply that arrives while the channel is on screen must stay unread.
    function isAgentChatOpen(agentId: string): boolean {
      return (
        !agentSetupOpen() &&
        !activeDirectMemberId() &&
        !channels.state.selectedId &&
        !windowPage.conversationCovered() &&
        activeAgent()?.id === agentId
      );
    }

    function isAgentChatReadable(agentId: string): boolean {
      return (
        appFocused() &&
        isAgentChatOpen(agentId) &&
        !heldUnreadAgentChats.has(agentConversationKey(activeServerId(), agentId))
      );
    }

    /**
     * The fallback for an open whose page never arrived: mark whatever the user
     * can actually see.
     *
     * It is skipped when an optimistic read already names the same boundary,
     * because that read is the same request - either still in flight or already
     * settled - and asking again would only chain a second identical call behind
     * it. The two arrive together whenever a live event advances the chat while
     * the open's page is still on the wire, which is a race, not a rare case.
     */
    function markLatestVisibleAgentMessageRead(agentId: string, serverId: string): void {
      flushConversationDeltas();
      const latestMessageId = latestVisibleAgentMessageId(conversations[agentId]?.messages);
      if (!latestMessageId) return;
      if (autoReadAgentMessages.get(agentConversationKey(serverId, agentId))?.messageId === latestMessageId) return;
      void markAgentMessagesRead(agentId, latestMessageId, serverId).catch((error) =>
        reportAutomaticReadFailure(agentId, error, serverId),
      );
    }

    /**
     * A read that the app sent by itself and that failed. When the connection to a joined server
     * dropped, the chat reads its latest page again after the reconnect, and that page sends the
     * read again. Only another failure shows in the chat.
     */
    function reportAutomaticReadFailure(agentId: string, error: unknown, serverId: string): void {
      if (isConnectionDrop(error)) {
        agentChatsToRetryRead.add(agentConversationKey(serverId, agentId));
        return;
      }
      appendUiError(agentId, error, currentText().t("chat.errorStatus.readState"), serverId);
    }

    function refreshAgentReadStateAfterFailure(
      agentId: string,
      messageId: string,
      serverId: string,
      minimumRevision: number,
      fallbackState: ConversationReadState | null,
    ): void {
      flushConversationDeltas();
      const trackingKey = agentConversationKey(serverId, agentId);
      const conversationAtStart = conversations[agentId];
      const applyFallback = () => {
        if (!scopeIsCurrent() || autoReadAgentMessages.has(trackingKey) || !fallbackState) return;
        const latest = conversations[agentId]?.read;
        if (latest?.unreadCount === 0 && latest.throughMessageId === messageId) {
          applyConversationReadState(agentId, fallbackState);
        }
      };
      void conversationPort()
        .agent.readConversationPage({ agentId, anchor: { type: "latest" }, limit: 1 }, serverId)
        .then((page) => {
          if (
            !scopeIsCurrent() ||
            conversations[agentId] !== conversationAtStart ||
            autoReadAgentMessages.has(trackingKey) ||
            page.revision < minimumRevision ||
            !page.readState
          ) {
            applyFallback();
            return;
          }
          applyConversationReadState(agentId, page.readState);
        })
        .catch(applyFallback);
    }

    function autoMarkAgentMessageRead(agentId: string, messageId: string, optimisticallyClearUnread = false): void {
      flushConversationDeltas();
      const serverId = scopeServerId;
      const trackingKey = agentConversationKey(serverId, agentId);
      if (heldUnreadAgentChats.has(trackingKey)) return;
      const decision = decideAgentAutoRead({
        messageId,
        current: conversations[agentId]?.read,
        tracked: autoReadAgentMessages.get(trackingKey),
        optimisticallyClearUnread,
        explicitlyOpened: explicitlyOpenedAgentChatId() === agentId,
        // Read, not consumed: the flag is spent below, on the one path that asks
        // main. It can only be set on that path anyway - a set flag is what stops
        // the decision being `deferred` - so spending it later changes nothing.
        retryingRead: agentChatsToRetryRead.has(trackingKey),
      });
      if (decision.kind === "deferred") return;
      if (decision.kind === "retained") {
        if (decision.state) applyConversationReadState(agentId, decision.state);
        return;
      }
      agentChatsToRetryRead.delete(trackingKey);
      const optimisticState = decision.optimisticState;
      autoReadAgentMessages.set(trackingKey, { messageId, status: "pending", optimisticState });
      if (optimisticState) applyConversationReadState(agentId, optimisticState);
      void markAgentMessagesRead(agentId, messageId, serverId, (state) => {
        if (autoReadAgentMessages.get(trackingKey)?.messageId !== messageId) return;
        autoReadAgentMessages.set(trackingKey, { messageId, status: "succeeded", state });
      }).catch((error) => {
        if (autoReadAgentMessages.get(trackingKey)?.messageId !== messageId) return;
        autoReadAgentMessages.delete(trackingKey);
        agentChatsToRetryRead.add(trackingKey);
        if (!scopeIsCurrent()) return;
        refreshAgentReadStateAfterFailure(
          agentId,
          messageId,
          serverId,
          conversations[agentId]?.revision ?? -1,
          decision.rollbackState,
        );
        reportAutomaticReadFailure(agentId, error, serverId);
      });
    }

    /**
     * Queues streamed text. Each frame applies the queued text once per message, so a fast stream does
     * not make a full message body and a new message object for each delta.
     */
    function applyConversationDelta(event: ConversationDeltaEvent) {
      queuedDeltas.push(event);
      cancelDeltaFrame ??= onNextFrame(flushConversationDeltas);
    }

    /** Whether a delta changes the conversation now: an applied or waiting snapshot can already hold it. */
    function deltaApplies(event: ConversationDeltaEvent): boolean {
      if (event.revision <= (conversations[event.agentId]?.revision ?? -1)) return false;
      const pendingSnapshot = pendingConversationSnapshots.get(event.agentId);
      return !pendingSnapshot || event.revision > pendingSnapshot.revision;
    }

    /**
     * Applies the queued text in arrival order. The next deltas of the same message join the first one
     * that applies: each of them has a higher revision, so each would apply after it.
     */
    function flushConversationDeltas(): void {
      cancelDeltaFrame?.();
      cancelDeltaFrame = undefined;
      if (queuedDeltas.length === 0) return;
      const events = queuedDeltas;
      queuedDeltas = [];
      let joined: ConversationDeltaEvent | undefined;
      for (const event of events) {
        if (savedChats.has(event.agentId)) {
          holdDelta(event);
          continue;
        }
        if (
          joined &&
          joined.agentId === event.agentId &&
          joined.messageId === event.messageId &&
          event.revision > joined.revision
        ) {
          const itemType = event.itemType ?? joined.itemType;
          joined = {
            ...joined,
            revision: event.revision,
            delta: joined.delta + event.delta,
            ...(itemType ? { itemType } : {}),
          };
          continue;
        }
        if (joined) applyDeltaNow(joined);
        joined = deltaApplies(event) ? event : undefined;
      }
      if (joined) applyDeltaNow(joined);
    }

    /**
     * Keeps streamed text for the live page. The events stay apart: the page can hold the text of the
     * first ones, and each event has its own revision to tell.
     */
    function holdDelta(event: ConversationDeltaEvent): void {
      if (droppedDeltas.has(event.agentId)) return;
      const held = heldDeltas.get(event.agentId);
      if (held && held.length >= HELD_DELTA_LIMIT) {
        // Text with a gap is worse than none: the host has it all.
        heldDeltas.delete(event.agentId);
        droppedDeltas.add(event.agentId);
      } else if (held) held.push(event);
      else heldDeltas.set(event.agentId, [event]);
    }

    function applyDeltaNow(event: ConversationDeltaEvent) {
      if (event.revision <= (conversations[event.agentId]?.revision ?? -1)) return;
      const pendingSnapshot = pendingConversationSnapshots.get(event.agentId);
      if (pendingSnapshot) {
        if (event.revision <= pendingSnapshot.revision) return;
        pendingConversationSnapshots.delete(event.agentId);
        applyConversation(pendingSnapshot, isAgentChatReadable(event.agentId));
      }
      const messageKey = agentMessageKey(event.agentId, event.messageId);
      const animate = conversations[event.agentId]?.loaded === true;
      let appended = false;
      updateConversation(event.agentId, (conversation) => {
        conversation.revision = event.revision;
        if (conversation.loaded !== true) conversation.loaded = true;
        const messages = conversation.messages;
        // A streamed message is near the end, so the search starts there.
        const existing = messages.findLast((message) => message.id === event.messageId);
        const thinking = existing
          ? undefined
          : messages.find((message) => message.kind === "thinking" && message.itemIds?.includes(event.messageId));
        const thinkingItemIndex = thinking?.itemIds?.indexOf(event.messageId) ?? -1;
        const rawBody =
          (rawAgentMessageBodies.get(messageKey) ??
            existing?.body ??
            (thinkingItemIndex >= 0 ? thinking?.items?.[thinkingItemIndex] : "") ??
            "") + event.delta;
        rawAgentMessageBodies.set(messageKey, rawBody);
        if (existing) {
          updateStored(existing, {
            ...existing,
            body: cleanAgentMessageText(rawBody),
            streaming: true,
            itemType: existing.itemType ?? event.itemType,
          });
          return;
        }
        if (thinking && thinkingItemIndex >= 0) {
          const items = [...(thinking.items ?? [])];
          items[thinkingItemIndex] = cleanAgentMessageText(rawBody);
          updateStored(thinking, { ...thinking, items, streaming: true });
          return;
        }
        const message = createStoredMessage({
          id: event.messageId,
          turnId: event.turnId,
          author: "agent",
          body: cleanAgentMessageText(rawBody),
          time: formatMessageTime(event.createdAt),
          createdAt: event.createdAt,
          streaming: true,
          animate,
          kind: "text",
          itemType: event.itemType,
        });
        appended = true;
        conversation.messages = [...messages, message];
        if (event.agentId !== activeAgentId()) trimToLatestPage(conversation);
      });
      if (appended) {
        const readState = conversations[event.agentId]?.read;
        if (isAgentChatReadable(event.agentId)) {
          autoMarkAgentMessageRead(event.agentId, event.messageId);
        } else if (readState) {
          applyConversationReadState(event.agentId, {
            ...readState,
            unreadCount: readState.unreadCount + 1,
            firstUnreadMessageId: readState.firstUnreadMessageId ?? event.messageId,
          });
        }
      }
    }

    function applyConversation(snapshot: ConversationSnapshot, markNewMessagesRead = false) {
      const agentId = snapshot.agentId;
      if (snapshot.revision < (conversations[agentId]?.revision ?? -1)) return;
      for (const message of snapshot.messages) {
        if (message.author === "user" || message.status !== "streaming") {
          rawAgentMessageBodies.delete(agentMessageKey(agentId, message.id));
        }
      }
      const initialLoad = conversations[agentId]?.loaded !== true;
      const inactive = agentId !== activeAgentId();
      const windowMode = conversations[agentId]?.windowMode ?? "latest";
      // A snapshot carries the latest part of the thread. An agent that is not open shows none of it,
      // and opening it reads the latest page again, so only the tail is converted and kept. A window
      // around an older message, from a search, converts the whole snapshot.
      const sourceMessages =
        inactive && windowMode === "latest" && snapshot.messages.length > INACTIVE_SNAPSHOT_TAIL
          ? snapshot.messages.slice(-INACTIVE_SNAPSHOT_TAIL)
          : snapshot.messages;
      // A snapshot that comes after the turn's end event can still name the turn as active.
      const activeTurnId = completedTurnByAgent.get(agentId) === snapshot.activeTurnId ? null : snapshot.activeTurnId;
      updateConversation(agentId, (conversation) => {
        conversation.revision = snapshot.revision;
        conversation.loaded = true;
        const previous = conversation.messages;
        // The rows of a saved copy stay in place, so the live chat takes over without a flash.
        const previousById = new Map(
          [...(savedChats.get(agentId)?.messages ?? []), ...previous].map((message) => [message.id, message]),
        );
        const allMappedMessages = toAgentMessages(sourceMessages, snapshot.agentId);
        const mappedMessages = retainThinkingMessages(
          previous,
          windowedSnapshotMessages(previous, allMappedMessages, {
            mode: windowMode,
            // Main also cuts a snapshot by size, so a window with older pages takes it as a tail too.
            capped:
              snapshot.messages.length >= CONVERSATION_SNAPSHOT_MESSAGE_LIMIT || conversation.page?.hasOlder === true,
          }),
          activeTurnId,
        );
        const next = mappedMessages.map((mapped) => {
          const existing = previousById.get(mapped.id);
          if (!existing) return createStoredMessage({ ...mapped, animate: !initialLoad });
          // A turn's thinking message gets its progress updates as changes, and each one enters as the
          // message did, so a change keeps the message's entrance.
          if (!agentMessagesEqual(existing, mapped))
            updateStored(existing, existing.animate === undefined ? mapped : { ...mapped, animate: existing.animate });
          return existing;
        });
        if (previous.length === next.length && previous.every((message, index) => message === next[index])) {
          return;
        }
        conversation.messages = next;
        if (!inactive) return;
        trimToLatestPage(conversation);
        if (sourceMessages !== snapshot.messages) conversation.page = { hasOlder: true, olderCursor: null };
      });
      noteLiveChat(agentId, snapshot.revision);
      const presentedRequestKey = presentedPromptResolutions()[agentId];
      const promptKey = ownChatAttentionKey(agentId);
      const pendingPrompt = pendingPrompts()[promptKey];
      const pendingRequestKey =
        pendingPrompt?.type === "prompt" ? promptRequestKey(pendingPrompt.turnId, pendingPrompt.requestId) : null;
      const submittedRequestKey = submittedPromptRequests()[agentId];
      const resolvedPendingPrompt =
        pendingRequestKey !== null &&
        snapshot.messages.some(
          (message) =>
            messagePromptRequestKey(message) === pendingRequestKey && message.questionPrompt?.resolution !== null,
        );
      if (
        presentedRequestKey &&
        snapshot.messages.some(
          (message) =>
            messagePromptRequestKey(message) === presentedRequestKey && message.questionPrompt?.resolution !== null,
        )
      ) {
        setPendingPrompts((current) => ({ ...current, [promptKey]: undefined }));
        setPresentedPromptResolutions((current) => ({ ...current, [agentId]: undefined }));
        setSubmittedPromptRequests((current) => ({ ...current, [agentId]: undefined }));
      } else if (
        resolvedPendingPrompt &&
        (activeAgent()?.id !== agentId || !submittedRequestKey || submittedRequestKey !== pendingRequestKey)
      ) {
        setPendingPrompts((current) => ({ ...current, [promptKey]: undefined }));
        setPresentedPromptResolutions((current) => ({ ...current, [agentId]: undefined }));
        setSubmittedPromptRequests((current) => ({ ...current, [agentId]: undefined }));
      }
      setActiveTurns((current) => ({
        ...current,
        [agentId]: activeTurnId,
      }));
      setTurnProgress((current) => {
        const progress = current[agentId];
        if (progress && progress.turnId !== snapshot.activeTurnId) delete current[agentId];
      });
      const readState = conversations[agentId]?.read;
      const latestIncomingMessage = markNewMessagesRead
        ? latestIncomingConversationMessage(snapshot.messages)
        : undefined;
      if (latestIncomingMessage) {
        autoMarkAgentMessageRead(agentId, latestIncomingMessage.id);
      } else if (readState) {
        applyConversationReadState(agentId, readStateForMessages(readState, snapshot.messages));
      }
    }

    /**
     * A page that streamed text overtook is not applied, but the place of the older messages that it
     * gives is still right. A chat with no place of its own, such as a chat trimmed while it was not
     * open, takes it: without it, a scroll up loads nothing (#11240). The chat keeps its own, newer
     * copy of each message, and gets only the page's messages before its first one. True when it took it.
     */
    function keepOlderHistoryPlace(page: ConversationPage): boolean {
      const conversation = conversations[page.agentId];
      if (!conversation || !lacksOlderCursor(conversation.page)) return false;
      const mapped = toAgentMessages(page.messages, page.agentId);
      const first = conversation.messages[0];
      const start = first ? mapped.findIndex((message) => message.id === first.id) : -1;
      // The chat must meet the page, or the place would leave a gap that the reader does not see.
      if (start === -1 && !conversation.messages.some((message) => message.id === mapped[0]?.id)) return false;
      const older = mapped
        .slice(0, Math.max(start, 0))
        .map((message) => createStoredMessage({ ...message, animate: false }));
      updateConversation(page.agentId, (current) => {
        current.messages = mergeConversationPage(current.messages, older, "older");
        current.references = { ...current.references, ...pageReferences(page) };
        current.missingReferences = { ...current.missingReferences, ...missingReplyOriginals(page) };
        current.page = page.pageInfo;
      });
      return true;
    }

    /**
     * Text that streams during a read moves the chat past the page. The page still says what each message
     * is that a text event made: an answer, which then shows as it arrives, or a note.
     */
    function describeStreamedMessages(page: ConversationPage): void {
      const types = new Map(page.messages.map((message) => [message.id, message.itemType]));
      updateConversation(page.agentId, (conversation) => {
        for (const message of conversation.messages)
          if (message.streaming === true && message.itemType === undefined) message.itemType = types.get(message.id);
      });
    }

    function applyConversationPage(
      page: ConversationPage,
      merge: "replace" | "older" | "latest",
      windowMode?: "latest" | "around",
    ): boolean {
      flushConversationDeltas();
      if (page.revision < (conversations[page.agentId]?.revision ?? -1)) {
        // The page completes a chat that had streamed text only, so it takes the place of the saved copy.
        if (merge !== "older" && keepOlderHistoryPlace(page)) noteLiveChat(page.agentId, page.revision);
        describeStreamedMessages(page);
        return false;
      }
      for (const message of page.messages) {
        const key = agentMessageKey(page.agentId, message.id);
        if (message.author !== "user" && message.status === "streaming") rawAgentMessageBodies.set(key, message.text);
        else rawAgentMessageBodies.delete(key);
      }
      const mapped = toAgentMessages(page.messages, page.agentId);
      updateConversation(page.agentId, (conversation) => {
        const currentMessages = conversation.messages;
        // The rows of a saved copy stay in place, so the live page takes over without a flash.
        const currentById = new Map(
          [...(savedChats.get(page.agentId)?.messages ?? []), ...currentMessages].map((message) => [
            message.id,
            message,
          ]),
        );
        const pageMessages = mapped.map((message) => {
          const stored = currentById.get(message.id);
          if (!stored) return createStoredMessage({ ...message, animate: false });
          if (!agentMessagesEqual(stored, message))
            updateStored(stored, stored.animate === undefined ? message : { ...message, animate: stored.animate });
          return stored;
        });
        // A delta that came before this page can show a commentary item as its own message. The page
        // groups that item under its turn's thinking message, so the loaded copy goes.
        const pageItemIds = new Set(page.messages.map((message) => message.id));
        // A latest page is the end of the thread. The loaded messages can reach further back, and
        // their cursor of the older pages stays. Two cases must not join end to end, because the
        // messages between would be out of view with no sign: a window around an old message keeps
        // its place, and loaded messages that the page does not meet give way to the page.
        const mappedIds = new Set(pageMessages.map((message) => message.id));
        // A chat with no page yet, or a trimmed one, has no cursor of its own, so it takes the page's.
        const trimmed = lacksOlderCursor(conversation.page);
        const tail = merge === "latest" && page.pageInfo.hasOlder && !trimmed;
        const keepsWindow = tail && conversation.windowMode === "around";
        const apart = tail && !keepsWindow && !currentMessages.some((message) => mappedIds.has(message.id));
        const kept = currentMessages.filter((message) => !pageItemIds.has(message.id));
        conversation.messages = keepsWindow
          ? windowedSnapshotMessages(currentMessages, pageMessages, { mode: "around", capped: true }).filter(
              (message) => mappedIds.has(message.id) || !pageItemIds.has(message.id),
            )
          : mergeConversationPage(kept, pageMessages, apart ? "replace" : merge);
        const first = conversation.messages[0];
        // The loaded messages start before the page, so the cursor of the older pages is still theirs.
        // A window that starts in the page dropped the page's messages before it, so it keeps its cursor too.
        const keepsOlder = keepsWindow || (tail && first !== undefined && !mappedIds.has(first.id));
        conversation.references = {
          ...(merge === "replace" ? {} : conversation.references),
          ...pageReferences(page),
        };
        conversation.missingReferences = {
          ...(merge === "replace" ? {} : conversation.missingReferences),
          ...missingReplyOriginals(page),
        };
        if (!keepsOlder) conversation.page = page.pageInfo;
        if (windowMode && !keepsWindow) conversation.windowMode = windowMode;
        conversation.revision = page.revision;
        conversation.loaded = true;
      });
      noteLiveChat(page.agentId, page.revision);
      if (merge === "latest")
        for (const messageId of openExchangesOutside(conversations[page.agentId]?.messages ?? [], page.messages))
          refreshOpenExchange(page.agentId, messageId);
      setActiveTurns((current) => ({
        ...current,
        [page.agentId]: completedTurnByAgent.get(page.agentId) === page.activeTurnId ? null : page.activeTurnId,
      }));
      if (page.readState && merge !== "older") {
        const trackedAutoRead = autoReadAgentMessages.get(agentConversationKey(activeServerId(), page.agentId));
        const latestIncomingMessage = latestIncomingConversationMessage(page.messages);
        const retainedState =
          trackedAutoRead && trackedAutoRead.messageId === latestIncomingMessage?.id
            ? retainedAutoReadState(trackedAutoRead)
            : null;
        applyConversationReadState(page.agentId, retainedState ?? page.readState);
      }
      return true;
    }

    /** The reads of loaded open requests that a latest page left out. A change during a read reads it again. */
    const openExchangeReads = new Map<string, { again: boolean }>();

    /** Puts the host's current copy of one loaded request in place. The rest of the chat stays as it is. */
    function refreshOpenExchange(agentId: string, messageId: string): void {
      const key = agentMessageKey(agentId, messageId);
      const running = openExchangeReads.get(key);
      if (running) {
        running.again = true;
        return;
      }
      const read = { again: true };
      openExchangeReads.set(key, read);
      void (async () => {
        try {
          while (read.again && ownsAgent(agentId)) {
            read.again = false;
            // The page around the request holds its whole turn at least, with the request as the host has it.
            const page = await conversationPort().agent.readConversationPage(
              {
                agentId,
                anchor: { type: "around", messageId },
                limit: 1,
              },
              scopeServerId,
            );
            const message = page.messages.find((candidate) => candidate.id === messageId);
            if (!scopeIsCurrent() || !message) return;
            const fresh = toAgentMessage(message, agentId);
            updateConversation(agentId, (conversation) => {
              const stored = conversation.messages.find((candidate) => candidate.id === messageId);
              if (stored && page.revision >= (conversation.revision ?? -1) && !agentMessagesEqual(stored, fresh))
                updateStored(stored, stored.animate === undefined ? fresh : { ...fresh, animate: stored.animate });
            });
          }
        } finally {
          // In the same step as the last check, so a later page starts a new read and is not lost.
          openExchangeReads.delete(key);
        }
      })()
        // The next latest page reads it again.
        .catch(() => undefined);
    }

    async function loadOlderAgentMessages(agentId = activeAgent()?.id): Promise<void> {
      if (!agentId || !ownsAgent(agentId) || conversations[agentId]?.olderLoading) return;
      const pageInfo = conversations[agentId]?.page;
      if (!pageInfo?.hasOlder || !pageInfo.olderCursor) return;
      const cursor = pageInfo.olderCursor;
      const conversationAtStart = conversations[agentId];
      const requestVersion = conversationPageRequests.get(agentId);
      const requestIsCurrent = () =>
        scopeIsCurrent() &&
        conversationPageRequests.get(agentId) === requestVersion &&
        conversations[agentId] !== undefined;
      updateConversation(agentId, (conversation) => {
        conversation.olderLoading = true;
        conversation.olderError = null;
      });
      try {
        const page = await conversationPort().agent.readConversationPage(
          {
            agentId,
            anchor: { type: "before", cursor },
            limit: 50,
          },
          scopeServerId,
        );
        if (!requestIsCurrent()) return;
        if (conversations[agentId]?.page?.olderCursor !== cursor) return;
        applyConversationPage(page, "older");
      } catch (error) {
        if (!requestIsCurrent()) return;
        updateConversation(agentId, (conversation) => {
          const text = currentText();
          conversation.olderError = text.errorMessage(error, text.t("chat.history.olderFailed"));
        });
      } finally {
        if (scopeIsCurrent() && conversations[agentId] === conversationAtStart) {
          updateConversation(agentId, (conversation) => {
            conversation.olderLoading = false;
          });
        }
      }
    }

    async function searchAgentMessages(
      agentId: string,
      query: string,
    ): Promise<{ messageIds: string[]; total: number }> {
      const analytics = desktopAnalytics.scope();
      try {
        const page = await conversationPort().agent.searchConversationMessages(
          { query, agentId, limit: 100 },
          scopeServerId,
        );
        analytics.track("search_action", { scope: "agent", result: "succeeded", result_count: page.total });
        return { messageIds: page.results.map((result) => result.message.id), total: page.total };
      } catch (error) {
        analytics.track("search_action", { scope: "agent", result: "failed", failure_code: "search_failed" });
        throw error;
      }
    }

    /** The side thread messages of the agent that have the `@` query. A message of the agent's own chat names no thread. */
    function searchAgentThreadMessages(agentId: string, query: string): Promise<ComposerThreadMessageMatch[]> {
      return collectThreadMessageMatches((cursor) =>
        conversationPort().agent.searchConversationMessages(
          {
            query,
            agentId,
            ...(cursor ? { cursor } : {}),
            limit: THREAD_MESSAGE_SEARCH_PAGE_LIMIT,
            includeSideThreads: true,
          },
          scopeServerId,
        ),
      );
    }

    function pruneInactiveAgentHistory(agentId: string): void {
      flushConversationDeltas();
      const messages = conversations[agentId]?.messages;
      if (!messages || messages.length <= LATEST_PAGE_SIZE) return;
      updateConversation(agentId, trimToLatestPage);
    }

    /**
     * Reads a page that takes the place of the page the open chat waits for. The answer of that read is
     * then dropped, so when this read fails, the chat reads its latest page again. Without that, a chat
     * with no message yet loads for ever. Null when a newer read took over.
     */
    async function readReplacingPage(
      agentId: string,
      anchor: ConversationPageAnchor,
      accept: (page: ConversationPage) => void = () => undefined,
    ): Promise<ConversationPage | null> {
      if (!ownsAgent(agentId)) return null;
      const request = (conversationPageRequests.get(agentId) ?? 0) + 1;
      conversationPageRequests.set(agentId, request);
      const isCurrent = () => scopeIsCurrent() && conversationPageRequests.get(agentId) === request;
      const endDroppedRead = () => {
        if (!conversations[agentId]?.loading) return false;
        updateConversation(agentId, (conversation) => {
          conversation.loading = false;
        });
        return true;
      };
      try {
        const page = await conversationPort().agent.readConversationPage({ agentId, anchor, limit: 50 }, scopeServerId);
        if (!isCurrent() || page.agentId !== agentId) return null;
        accept(page);
        endDroppedRead();
        return page;
      } catch (error) {
        if (isCurrent() && endDroppedRead() && activeAgentId() === agentId)
          setAgentChatOpenRevision((current) => current + 1);
        throw error;
      }
    }

    async function loadLatestAgentMessages(agentId: string): Promise<void> {
      const page = await readReplacingPage(agentId, { type: "latest" });
      if (page) applyConversationPage(page, "replace", "latest");
    }

    async function loadAgentMessagePage(agentId: string, messageId: string): Promise<ConversationPage | null> {
      const page = await readReplacingPage(agentId, { type: "around", messageId }, (candidate) => {
        if (!candidate.messages.some((message) => message.id === messageId))
          throw new Error(currentText().t("chat.messageUnavailable"));
      });
      if (page) applyConversationPage(page, "replace", "around");
      return page;
    }

    function markReplyCompleted(agentId: string) {
      clearRecentReply(agentId);
      if (appFocused()) return;
      updateConversation(agentId, (conversation) => {
        conversation.recentReply = true;
      });
    }

    function clearRecentReply(agentId: string) {
      if (!conversations[agentId]?.recentReply) return;
      updateConversation(agentId, (conversation) => {
        conversation.recentReply = false;
      });
    }

    async function sendMessage(
      body: string,
      attachmentDraftIds: string[],
      replyToMessageId: string | null,
      target?: { agentId: string; serverId: string },
      clientMessageId?: string,
      voiceRecordingDraftId?: string,
      createArtifact?: boolean,
      queueOnly?: boolean,
    ): Promise<SendMessageResult> {
      const agentId = target?.agentId ?? activeAgent()?.id;
      const serverId = target?.serverId ?? scopeServerId;
      if (!agentId || !ownsAgent(agentId, serverId) || (!body.trim() && attachmentDraftIds.length === 0))
        return { error: currentText().t("chat.errorStatus.send") };
      return sendMessageToAgent(
        agentId,
        body,
        attachmentDraftIds,
        replyToMessageId,
        serverId,
        clientMessageId,
        voiceRecordingDraftId,
        createArtifact,
        queueOnly,
      );
    }

    /** The failure goes back to the pending message, which shows it with Retry. */
    async function sendMessageToAgent(
      agentId: string,
      body: string,
      attachmentDraftIds: string[],
      replyToMessageId: string | null = null,
      serverId = scopeServerId,
      clientMessageId?: string,
      voiceRecordingDraftId?: string,
      createArtifact?: boolean,
      queueOnly?: boolean,
    ): Promise<SendMessageResult> {
      const analytics = desktopAnalytics.scope();
      const properties = analyticsAgentProperties(agentId);
      const attachmentKinds = takeAttachmentKinds(attachmentDraftIds);
      const finishSending = queueOnly ? undefined : startSending(serverId, agentId);
      try {
        const input = {
          agentId,
          text: body.trim(),
          attachmentDraftIds,
          ...(replyToMessageId ? { replyToMessageId } : {}),
          ...(clientMessageId ? { clientMessageId } : {}),
          ...(voiceRecordingDraftId ? { voiceRecordingDraftId } : {}),
          ...(createArtifact ? { createArtifact: true } : {}),
          ...(queueOnly ? { queueOnly: true } : {}),
        };
        noteAgentRequest(serverId, agentId);
        const receipt = await conversationPort().agent.sendMessage(input, serverId);
        const errorKey = agentConversationKey(serverId, agentId);
        setUiErrors((current) => ({ ...current, [errorKey]: [] }));
        analytics.track("message_send", {
          ...(properties ?? {}),
          channel: "agent",
          attachment_count: attachmentDraftIds.length,
          attachment_kinds: attachmentKinds,
          is_reply: replyToMessageId !== null,
          result: "succeeded",
          delivery_count: receipt.deliveries.length,
        });
        noteAgentMessageSent();
        noteSocialFollowMessageSent();
        const messageId = receipt.deliveries[0]?.id ?? receipt.messageId;
        // The pending message does not wait for read state: it is the user's own message.
        markAgentMessagesRead(agentId, messageId, serverId).catch((error: unknown) => {
          reportAutomaticReadFailure(agentId, error, serverId);
        });
        return { messageId };
      } catch (error) {
        analytics.track("message_send", {
          ...(properties ?? {}),
          channel: "agent",
          attachment_count: attachmentDraftIds.length,
          attachment_kinds: attachmentKinds,
          is_reply: replyToMessageId !== null,
          result: "failed",
          failure_code: "send_failed",
        });
        const { t, errorDetails } = currentText();
        const details = errorDetails(error, t("chat.errorStatus.send"));
        // The reference tells the pending message whether the request left this computer.
        return { error: details.message, reference: details.reference };
      } finally {
        finishSending?.();
      }
    }

    async function markAgentMessagesRead(
      agentId = activeAgent()?.id,
      throughMessageId?: string | null,
      serverId = scopeServerId,
      onSuccess?: (state: ConversationReadState) => void,
    ): Promise<void> {
      if (!agentId || !ownsAgent(agentId, serverId)) return;
      // A saved copy can miss the newest messages, so it marks nothing read.
      if (throughMessageId === undefined && savedChats.has(agentId)) return;
      flushConversationDeltas();
      const requestKey = agentConversationKey(serverId, agentId);
      // Automatic reads stop before this for a chat marked unread, so this read is the user's.
      heldUnreadAgentChats.delete(requestKey);
      const conversationAtStart = conversations[agentId];
      const visibleMessageIdAtStart = latestVisibleAgentMessageId(conversations[agentId]?.messages);
      // The same boundary as an automatic read. A chat with no message the host counts reads through its newest message.
      const boundary =
        throughMessageId ??
        visibleMessageIdAtStart ??
        conversations[agentId]?.messages
          ?.filter((message) => !message.id.startsWith("thinking:") && !message.id.startsWith("ui-"))
          .at(-1)?.id ??
        null;
      const previousOperation = conversationReadOperations.get(requestKey) ?? Promise.resolve();
      const operation: Promise<void> = previousOperation
        .catch(() => undefined)
        .then(async () => {
          if (!ownsAgent(agentId, serverId)) return;
          const state: ConversationReadState = await conversationPort().agent.markConversationRead(
            {
              agentId,
              throughMessageId: boundary,
            },
            serverId,
          );
          agentChatsToRetryRead.delete(requestKey);
          // The read is saved now, so an earlier failure to save it no longer holds.
          clearUiErrors(currentText().t("chat.errorStatus.readState"), requestKey);
          flushConversationDeltas();
          const nextState = isAgentChatReadable(agentId)
            ? state
            : preserveKnownAgentUnread(state, boundary, conversations[agentId]?.messages ?? []);
          onSuccess?.(nextState);
          const trackedAutoRead = autoReadAgentMessages.get(requestKey);
          const supersededByAutoRead = Boolean(trackedAutoRead && trackedAutoRead.messageId !== boundary);
          if (scopeIsCurrent() && conversations[agentId] === conversationAtStart && !supersededByAutoRead) {
            applyConversationReadState(agentId, nextState);
            if (nextState.unreadCount === 0) clearRecentReply(agentId);
          }
          const latestMessageId = latestVisibleAgentMessageId(conversations[agentId]?.messages);
          if (
            conversationReadOperations.get(requestKey) === operation &&
            scopeIsCurrent() &&
            isAgentChatReadable(agentId) &&
            latestMessageId &&
            latestMessageId !== boundary &&
            latestMessageId !== visibleMessageIdAtStart
          ) {
            queueMicrotask(() => {
              flushConversationDeltas();
              const latestVisibleMessageId = latestVisibleAgentMessageId(conversations[agentId]?.messages);
              if (
                scopeIsCurrent() &&
                isAgentChatReadable(agentId) &&
                latestVisibleMessageId &&
                latestVisibleMessageId !== boundary &&
                latestVisibleMessageId !== visibleMessageIdAtStart
              ) {
                void markAgentMessagesRead(agentId, latestVisibleMessageId, serverId).catch((error) =>
                  reportAutomaticReadFailure(agentId, error, serverId),
                );
              }
            });
          }
        });
      conversationReadOperations.set(requestKey, operation);
      try {
        await operation;
      } finally {
        if (conversationReadOperations.get(requestKey) === operation) conversationReadOperations.delete(requestKey);
      }
    }

    /**
     * Marks an agent message and the messages after it unread. The open chat stays open and moves its
     * NEW line to that message; the next open of the chat marks it read again.
     */
    async function markAgentMessagesUnread(
      agentId: string,
      fromMessageId: string,
      serverId = scopeServerId,
    ): Promise<void> {
      const requestKey = agentConversationKey(serverId, agentId);
      heldUnreadAgentChats.add(requestKey);
      const operation: Promise<void> = (conversationReadOperations.get(requestKey) ?? Promise.resolve())
        .catch(() => undefined)
        .then(async () => {
          if (!ownsAgent(agentId, serverId)) return;
          const state = await conversationPort().agent.markConversationUnread({ agentId, fromMessageId }, serverId);
          // A finished automatic read would otherwise apply its read state again.
          autoReadAgentMessages.delete(requestKey);
          if (scopeIsCurrent()) applyConversationReadState(agentId, state);
        });
      conversationReadOperations.set(requestKey, operation);
      try {
        await operation;
      } catch (error) {
        heldUnreadAgentChats.delete(requestKey);
        appendUiError(agentId, error, currentText().t("chat.errorStatus.readState"), serverId);
      } finally {
        if (conversationReadOperations.get(requestKey) === operation) conversationReadOperations.delete(requestKey);
      }
    }

    /** The pinned messages of an agent on the active server, Pin or Unpin on one message, and their changes. */
    const messagePins: ConversationMessagePins = {
      list: (agentId) => conversationPort().agent.listPinnedMessages(agentId, scopeServerId),
      set: (input) => conversationPort().agent.setMessagePinned(input, scopeServerId),
      subscribe: (agentId, changed) => {
        const serverId = scopeServerId;
        return conversationPort().agent.onScopedEvent((scoped) => {
          if (
            scoped.serverId === serverId &&
            scoped.event.type === "message-pins-changed" &&
            scoped.event.agentId === agentId
          )
            changed();
        });
      },
    };

    /** Takes a deleted message off a saved copy on show. */
    function removeSavedMessage(agentId: string, messageId: string): void {
      const saved = savedChats.get(agentId);
      // A copy that is still on its way can hold the message.
      if (!saved) {
        forgetSavedChat(agentId);
        return;
      }
      const { [messageId]: _, ...references } = saved.references;
      savedChats.set(agentId, {
        ...saved,
        messages: saved.messages.filter((message) => message.id !== messageId),
        references,
        missingReferences: { ...saved.missingReferences, [messageId]: true },
      });
      setShownSavedChats(new Map(savedChats));
    }

    /**
     * Deletes a message of an agent's chat, or of one of its side threads with `taskId`. The host
     * publishes the change, but a merge of the latest page keeps the loaded messages that the page
     * does not hold, so the chat removes the message itself. A reply that quotes it shows the original
     * as deleted. A failure throws to the dialog that asked.
     */
    async function deleteAgentMessage(
      agentId: string,
      messageId: string,
      taskId?: string,
      serverId = scopeServerId,
    ): Promise<void> {
      if (!ownsAgent(agentId, serverId)) throw new Error(currentText().t("server.settings.unavailable"));
      await conversationPort().agent.deleteConversationMessage(
        taskId === undefined ? { agentId, messageId } : { agentId, messageId, taskId },
        serverId,
      );
      if (taskId !== undefined || !scopeIsCurrent()) return;
      removeSavedMessage(agentId, messageId);
      if (!conversations[agentId]) return;
      flushConversationDeltas();
      rawAgentMessageBodies.delete(agentMessageKey(agentId, messageId));
      updateConversation(agentId, (conversation) => {
        conversation.messages = conversation.messages.filter((message) => message.id !== messageId);
        conversation.references = Object.fromEntries(
          Object.entries(conversation.references ?? {}).filter(([id]) => id !== messageId),
        );
        conversation.missingReferences = { ...conversation.missingReferences, [messageId]: true };
      });
    }

    /**
     * Marks an agent's chat read through its newest message, which may not be loaded yet, and its side
     * threads read. The sidebar badge also counts the side threads, such as a routine's thread.
     */
    async function markAgentChatRead(agentId: string, serverId = scopeServerId): Promise<void> {
      const reportFailure = (error: unknown) =>
        appendUiError(agentId, error, currentText().t("chat.errorStatus.readState"), serverId);
      const readOwnChat = async () => {
        const page = await conversationPort().agent.readConversationPage(
          { agentId, anchor: { type: "latest" }, limit: 1 },
          serverId,
        );
        const latestMessageId = page.messages.at(-1)?.id;
        if (latestMessageId) await markAgentMessagesRead(agentId, latestMessageId, serverId);
      };
      await Promise.all([
        (unreadReplies()[agentId] ?? 0) > 0 ? readOwnChat().catch(reportFailure) : undefined,
        (agentTasks.unreadTotals()[agentId] ?? 0) > 0
          ? agentTasks.markAllTasksRead(agentId).catch(reportFailure)
          : undefined,
      ]);
    }

    /** Marks each unread agent chat read, as `markAgentChatRead` does. */
    async function markAllAgentMessagesRead(): Promise<void> {
      const serverId = scopeServerId;
      // Only listed agents: a read of an id the host no longer knows creates that agent again.
      await Promise.all(agentList().map((agent) => markAgentChatRead(agent.id, serverId)));
    }

    /**
     * Marks the newest agent reply of a chat unread, from the sidebar. The reply may not be loaded yet,
     * so this reads the latest page. The chat stays unread until the user opens it again.
     */
    async function markAgentChatUnread(agentId: string, serverId = scopeServerId): Promise<void> {
      try {
        const page = await conversationPort().agent.readConversationPage(
          { agentId, anchor: { type: "latest" }, limit: LATEST_PAGE_SIZE },
          serverId,
        );
        const latestReply = latestIncomingConversationMessage(page.messages);
        if (latestReply) await markAgentMessagesUnread(agentId, latestReply.id, serverId);
      } catch (error) {
        appendUiError(agentId, error, currentText().t("chat.errorStatus.readState"), serverId);
      }
    }

    function presentPromptResolution(agentId: string, turnId: string, requestId: string | number): void {
      const requestKey = promptRequestKey(turnId, requestId);
      if (!requestKey) return;
      const promptKey = ownChatAttentionKey(agentId);
      const currentPrompt = pendingPrompts()[promptKey];
      if (
        currentPrompt?.type !== "prompt" ||
        promptRequestKey(currentPrompt.turnId, currentPrompt.requestId) !== requestKey
      ) {
        return;
      }
      flushConversationDeltas();
      const persisted = (conversations[agentId]?.messages ?? []).some(
        (message) => messagePromptRequestKey(message) === requestKey && message.questionPrompt?.resolution !== null,
      );
      if (persisted) {
        setPendingPrompts((current) => ({ ...current, [promptKey]: undefined }));
        setPresentedPromptResolutions((current) => ({ ...current, [agentId]: undefined }));
        setSubmittedPromptRequests((current) => ({ ...current, [agentId]: undefined }));
        return;
      }
      setPresentedPromptResolutions((current) => ({ ...current, [agentId]: requestKey }));
    }

    // A frame asked for before the window hid comes only when it shows again, so the change of
    // visibility applies what waits for it.
    document.addEventListener("visibilitychange", applyPendingConversations);
    onCleanup(() => {
      document.removeEventListener("visibilitychange", applyPendingConversations);
      cancelConversationFrame?.();
      cancelDeltaFrame?.();
    });

    return {
      conversations,
      savedChat,
      forgetSavedChat,
      retryConversation: () => setAgentChatOpenRevision((current) => current + 1),
      unreadReplies,
      agentUnreadReplies,
      recentReplies,
      activeMessages,
      agentChatsToRetryRead,
      initializeConversation,
      removeConversation,
      applyRuntimeMessages,
      requestConversationRead,
      clearRecentReplies,
      applyConversationReads,
      scheduleConversation,
      isAgentChatOpen,
      isAgentChatReadable,
      autoMarkAgentMessageRead,
      applyConversationDelta,
      flushConversationDeltas,
      applyConversationPage,
      loadOlderAgentMessages,
      loadLatestAgentMessages,
      loadAgentMessagePage,
      pruneInactiveAgentHistory,
      markReplyCompleted,
      clearRecentReply,
      searchAgentMessages,
      searchAgentThreadMessages,
      sendMessage,
      markAgentMessagesRead,
      markAgentMessagesUnread,
      deleteAgentMessage,
      messagePins,
      markAgentChatRead,
      markAgentChatUnread,
      markAllAgentMessagesRead,
      presentPromptResolution,
      // See `AppProviders`: a chat window sends no typing state.
      setTeamTyping: chatWindow
        ? () => undefined
        : (agentId: string, typing: boolean) => notifyTeamTyping(agentId, typing, scopeServerId),
    };
  },
});

export const ConversationProvider = Conversation.provider;
export const useConversation = Conversation.use;
