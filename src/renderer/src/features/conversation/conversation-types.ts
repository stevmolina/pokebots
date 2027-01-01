import type {
  AccountUsage,
  AgentApproval,
  AgentContextState,
  AgentDefaults,
  AgentEvent,
  AgentModelChoice,
  AgentProviderId,
  AgentQueueWait,
  AgentStatus,
  AgentSteerWait,
  AgentTask,
  AgentTaskRuntime,
  AgentWait,
  AttachmentSummary,
  AvatarColor,
  AvatarImageInput,
  BrowserControlState,
  BrowserTab,
  BusyMessageMode,
  ClientAgentModelOption,
  ConversationSnapshot,
  CustomAgentSummary,
  CustomProviderRestart,
  CustomProviderSummary,
  DraftAttachment,
  FilePreview,
  ProviderRuntimeStatus,
  QueueSnapshot,
  ResponseStyle,
  RoutineFields,
  ServerSummary,
  TeamPresenceSnapshot,
  UpdateAgentAdminSettingsInput,
  UpdateAgentInput,
  UpdateCustomProviderInput,
  WorkspaceDirectory,
} from "@pokebots/contracts/ipc";
import type { ConversationUiBlock } from "@pokebots/contracts/ui-blocks";
import type { AgentMessage, AgentProfile, ComposerAgent, ComposerThreadMessageMatch } from "@pokebots/ui/data";
import type { BrowserViewRuntime } from "@pokebots/ui/features/browser/BrowserLiveView";
import type { ChannelWorker } from "@pokebots/ui/features/channels/ChannelActivityIndicator";
import type { AwaitingReplyItem } from "@pokebots/ui/features/conversation/AwaitingReplies";
import type { UsageLimitAskCardProps } from "@pokebots/ui/features/conversation/BackupModels";
import type { ChatMessageAuthor } from "@pokebots/ui/features/conversation/ChatMessageRow";
import type { UnloadedHistory } from "@pokebots/ui/features/conversation/ChatScrollRail";
import type { ComposerRunOnProps } from "@pokebots/ui/features/conversation/ComposerRunOn";
import type { ConversationHeaderSnooze } from "@pokebots/ui/features/conversation/ConversationHeader";
import type { ComposerGuest } from "@pokebots/ui/features/conversation/composer-picker";
import type { SidePanelPane } from "@pokebots/ui/features/conversation/SidePanel";
import type { AgentThreadOlderMessages } from "@pokebots/ui/features/conversation/threads/AgentThreadView";
import type { ThreadHeaderProps, ThreadItem } from "@pokebots/ui/features/conversation/threads/thread-types";
import type { SidebarAgentWait } from "@pokebots/ui/features/sidebar/sidebar-agent-states";
import type { JSX } from "@solidjs/web";
import type { ConnectorRegistry } from "../connectors/connector-registry";
import type { AppSettingLinkId } from "../settings/setting-link-targets";
import type { ConversationLineage } from "./conversation-lineage";
import type { ConversationRuntime } from "./conversation-runtime";
import type { ServerInstallWatch } from "./ServerInstallChatCard";
import type { TurnStepLines } from "./turn-step-lines";

/**
 * What a conversation is, as data. These live apart from `ConversationView.tsx`
 * because fifteen of this feature's modules - the scope, the controller, the
 * draft logic and every store - name one of these types and none of them render
 * anything. Reading them from the entry component made `conversation-scope.ts`
 * and `ConversationView.tsx` import each other: a cycle `noImportCycles` lets
 * through only because one direction is `import type`.
 */

/** Opens an agent's settings panel. A `routine` opens that routine's settings in it; `"new"` starts a routine. */
export interface AgentSettingsRequest {
  agentId: string;
  nonce: number;
  routine?: { routineId: string; name: string } | "new";
}

/** The conversation that a draft, an error or a send belongs to. For a channel, `agentId` is the channel id. */
export interface ConversationTarget {
  agentId: string;
  serverId: string;
}

/** What was said so far in a recording, and the conversation it is dictated into. */
export interface VoiceLiveTranscript extends ConversationTarget {
  text: string;
  /** The side thread draft that the recording is dictated into. Undefined for the agent's own chat. */
  threadKey?: string | undefined;
}

/** A browser takeover that an agent's turn waits for. */
export type BrowserTakeoverRequest = Extract<AgentEvent, { type: "browser-takeover-requested" }>["request"];

/** How an answer to a prompt reports a failure. */
export interface PromptAnswerOptions {
  /**
   * Gets the error of an answer that failed, for a card that shows it itself. Without it the app
   * reports the failure in the conversation (desktop) or the answer throws (web client).
   */
  onError?: ((error: unknown) => void) | undefined;
}

/**
 * A channel in the conversation view: a chat that people and several agents share. The view reads it
 * once, when it opens, so a view is a channel view or an agent view for all of its life, and the agent
 * view reads nothing of it.
 *
 * With a channel, `agent` is undefined. A person's message has `author: "you"` and its `senderMember`;
 * an agent's message has `author: "agent"` and its `senderAgentId`. The prompt, approval and takeover
 * props are the newest ones of the agents that work in the channel. `activeTurnId` is set while work
 * runs that Stop ends.
 *
 * The components are slots of the renderer's channel feature, which reads the channel store.
 */
export interface ConversationChannelSource {
  /** The channel id. The composer target of the channel has it as its `agentId`. */
  id: string;
  name: () => string;
  /** An archived channel takes no message and no answer. */
  readOnly: () => boolean;
  /** Why a read-only channel takes no message, when it is not archived. */
  readOnlyNotice?: (() => string | undefined) | undefined;
  /** The words of the empty message box, when the channel has its own. */
  placeholder?: (() => string | undefined) | undefined;
  /** Bots of other people that a mention can name, after the member agents. */
  guests?: (() => readonly ComposerGuest[] | undefined) | undefined;
  /** The bots of other people in a shared room, for the chips of mentions in messages. */
  mentionedGuests?: (() => readonly ComposerAgent[]) | undefined;
  /** A room that people of other servers are in. Its messages never name a server. */
  sharedRoom?: (() => boolean) | undefined;
  roomPhoto?: (name: string) => string | null;
  /** Actions of the chat header, after the title. */
  HeaderActions?: (() => JSX.Element) | undefined;
  /** The channel takes no file, so the composer offers none. */
  attachmentsHidden?: (() => boolean) | undefined;
  /** The agent that wrote an agent row, with the name the channel keeps for it. */
  author: (message: AgentMessage) => ChatMessageAuthor;
  /** A person's message that this user sent, not another member's. */
  ownMessage: (message: AgentMessage) => boolean;
  /** The agents that work now. */
  workers: () => ChannelWorker[];
  /** The threads of the members in this channel. The Browser pane shows the tabs that they own. */
  memberThreadIds: () => ReadonlySet<string>;
  /**
   * The member thread that a new tab of the Browser pane goes to: the browser member of the Browser
   * setting, else the lead, else the first member. Null when no member can use the browser here, or
   * when that member has no thread in the channel yet.
   */
  browserOwner: () => { agentId: string; threadId: string } | null;
  /** The turns of the workers that run now, whose steps show under the activity line. */
  workingTurns: () => readonly string[];
  /** The agent that the prompt, approval or takeover on screen comes from. */
  interactionAgentName: () => string | undefined;
  /** The agents that a lead asked and that did not reply yet. */
  awaitingReplies: () => readonly AwaitingReplyItem[];
  /** Stops the sub-task of an awaiting row, with the run below it. It does nothing while the channel is read-only. */
  stopAwaitingReply?: ((taskId: string) => void) | undefined;
  HeaderTitle: (props: { onOpenSettings: () => void }) => JSX.Element;
  SettingsPane: (props: ConversationChannelSettingsPaneProps) => JSX.Element;
  /** The threads of a shared room. A channel that is not a room, or a host without threads, shows none. */
  threads?: ConversationChannelThreads | undefined;
  /** Shows above the composer: the stopped tasks, and why the channel cannot work. */
  AboveComposer: () => JSX.Element;
  /** Shows in place of the transcript while the channel has no message. */
  EmptyState: () => JSX.Element;
}

/**
 * The threads of a shared room. A thread hangs under one message of the main chat, and shows in the
 * side panel beside the chat. Its id is the id of its first message.
 */
export interface ConversationChannelThreads {
  /** The tab of a thread in the side panel, or undefined for one that the room does not have. */
  tab: (rootId: string) => ThreadItem | undefined;
  /** Whether the reader can start or continue a thread under this message. */
  canReply: (message: AgentMessage) => boolean;
  /** The lines of the threads under a message of the main chat. */
  Rows: (props: { messageId: string; openId: string | null; onOpen: (rootId: string) => void }) => JSX.Element;
  Pane: (props: { rootId: string; resizer: JSX.Element }) => JSX.Element;
}

export interface ConversationChannelSettingsPaneProps {
  maxWidth: () => number;
  onWidthChange: (width: number) => void;
  onClose: () => void;
}

export interface ConversationProps {
  /** Snooze trigger for the open chat, shown in the conversation header. */
  snooze?: ConversationHeaderSnooze | undefined;
  /** The messages of this server that wait for their turn, of each chat. */
  queueWaits?: AgentQueueWait[] | undefined;
  /** The steered messages of this server that a running turn did not read yet, of each chat. */
  steerWaits?: AgentSteerWait[] | undefined;
  /** Ends the running step, so the agent reads the waiting message now. */
  onSendSteerNow?: ((wait: AgentSteerWait) => Promise<void>) | undefined;
  /** A channel, in place of an agent. Read once, when the view opens. */
  channel?: ConversationChannelSource | undefined;
  contextState?: AgentContextState | undefined;
  runtime?: ConversationRuntime | undefined;
  notice?: JSX.Element | undefined;
  /**
   * The messages are the copy that this computer keeps of a joined server's chat. The live page is on
   * its way, so the chat does not load older messages or settle where it opens yet.
   */
  savedCopy?: boolean | undefined;
  /** The chat has no page to show yet, and nothing else in the pane says why. */
  historyLoading?: boolean | undefined;
  /** A history refresh failure. The loaded messages stay visible. */
  historyLoadError?: string | null | undefined;
  onRetryHistory?: (() => void) | undefined;
  onOpenUsage?: ((trigger: HTMLButtonElement) => void) | undefined;
  onOpenMarketplace?: (() => void) | undefined;
  /**
   * An app of a suggestion card. `connect` is true only when the person pressed Connect on the card:
   * a catalog plugin then connects in a dialog over the chat, and a connector's page starts its connect
   * step. Otherwise Marketplace opens at the app.
   */
  onOpenMarketplaceApp?: ((request: { appId: string; connect: boolean }) => void) | undefined;
  /**
   * The action that opens Settings of this computer at the row of an app setting card, or undefined where
   * this window does not show the row's tab. Absent in the web client: the card then says where it is.
   */
  appSettingOpener?: ((settingId: AppSettingLinkId) => (() => void) | undefined) | undefined;
  /** The connectors of the server on screen, which a suggestion card for a connector reads. */
  connectors?: ConnectorRegistry | undefined;
  /**
   * Opens the Marketplace page of the row that an agent's sign-in card names, which signs in to it. Absent
   * where this client cannot sign in for the server on screen; the card then says where to sign in.
   */
  onOpenMcpSignIn?: ((mcpServerId: string, trigger: HTMLElement | null) => void) | undefined;
  /**
   * Reads the live view link of a cloud computer that an agent started, from the server's owner or admin
   * machine list, and opens it. Resolves false when the list does not have the machine. Absent where
   * this account may not manage the server's cloud computers: the card then has no button. `openHere`
   * opens the link somewhere else than the client's default for this press, such as the built-in browser.
   */
  onOpenComputerLiveView?:
    | ((machineId: string, openHere?: (link: Promise<string | null>) => Promise<boolean>) => Promise<boolean>)
    | undefined;
  /**
   * Fetches a screenshot of a cloud computer's desktop. Returns a data URL or null if the machine is
   * not running or the screenshot cannot be taken. Absent where the account may not manage cloud computers.
   */
  onFetchComputerScreenshot?: ((machineId: string) => Promise<string | null>) | undefined;
  /** Whether the server on screen holds a sign-in for an MCP row, as the Marketplace last read it. */
  mcpSignedIn?: ((mcpServerId: string) => boolean) | undefined;
  /**
   * Reads `mcpSignedIn` again from the server on screen. Called for each new Sign in card: the card
   * shows Sign in or Continue from it, and a read from before the agent's test can still say that a
   * sign-in the server has since refused is current (#6661).
   */
  refreshMcpSignIns?: (() => void) | undefined;
  /**
   * The server list that an install command card watches until its new server is online. Absent where
   * this client cannot open a server; the card then stays a marker.
   */
  serverInstall?: ServerInstallWatch | undefined;
  platform?: import("@pokebots/contracts/ipc").AppInfo["platform"] | undefined;
  /**
   * The desktop app has the macOS photo picker (`AppInfo.photoPicker`), so the "+" menu offers Photos.
   * The web client never sets it: the browser's own file picker already offers the photo library.
   */
  photoPicker?: boolean | undefined;
  /**
   * Opens Quick Chat with the screen picker for the agent on screen. Only the main window of the desktop
   * app has it, while Quick Chat is on and this computer can pick from the screen.
   */
  onPointAndChat?: (() => void) | undefined;

  agentStatus: AgentStatus;
  /** A joined server's agents are still on their way, so the composer says that it connects. */
  agentsConnecting?: boolean | undefined;
  /**
   * The joined server is connecting, reconnecting or still loading, so `agentStatus` is the last one
   * that the client knows, or a placeholder. A message goes to the outbox and the host gets it when
   * the link is back, as long as the agent is not known to be stopped or blocked. Never set for a
   * server that is asleep or has an incompatible version, and never when the host has answered.
   */
  sendsWaitForHost?: boolean | undefined;
  /**
   * The plan windows for the active agent's provider and model, when the account usage has them.
   * The composer reads them for one thing only: a window at 100% means the next send is refused by
   * the provider, so the notice has to say so before the user writes the message.
   */
  accountUsage?: AccountUsage | null | undefined;
  providerRuntimeStatuses?: Partial<Record<AgentProviderId, ProviderRuntimeStatus>> | undefined;
  /**
   * The endpoints of the active server, so both model pickers can tell a custom model from an
   * OpenCode one. It travels as a prop rather than through `useCustomProviders()`, the same
   * path `providerRuntimeStatuses` above already takes.
   */
  customProviders?: readonly CustomProviderSummary[] | undefined;
  /**
   * Saves an edit of one of `customProviders`. Only for this computer: a Team API list and edit keep
   * the released model fields, id and name, so a joined server's host does not show or take what a
   * model accepts.
   */
  onUpdateCustomProvider?: ((input: UpdateCustomProviderInput) => Promise<CustomProviderRestart>) | undefined;
  /** The user's own ACP agents on this computer, for the model picker's Custom tab. */
  customAgents?: readonly CustomAgentSummary[] | undefined;
  onDownloadProvider?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  onCancelProviderDownload?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  onConnectProvider?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  canConnectProvider?: ((provider: AgentProviderId) => boolean) | undefined;
  /**
   * Take the user to the provider's sign-in. Separate from `onConnectProvider`, which is the
   * managed-download path and is withheld when downloads are unavailable: a signed-out provider
   * needs a way in whether or not Pokebots manages its CLI.
   */
  onSignInProvider?: ((provider: AgentProviderId) => void | Promise<void>) | undefined;
  /** The sign-in of one account of a provider. Absent where this person cannot sign accounts in. */
  onSignInProviderAccount?: ((provider: AgentProviderId, accountId: string) => void | Promise<void>) | undefined;
  /** The code sign-in, for a provider that has one, when the browser sign-in is slow or fails. */
  browserAlternative?: boolean | undefined;
  onSignInWithCodeProvider?: ((provider: AgentProviderId) => void) | undefined;
  /** Open the Providers section of this server's settings, where the user adds an endpoint. */
  onManageProviders?: ((trigger: HTMLElement) => void) | undefined;
  /** Opens the settings of the server that runs the agent. */
  onOpenServerSettings?: ((serverId: string, trigger: HTMLElement) => void) | undefined;
  /**
   * Open the Browser profiles section of the settings of the server that runs the agent. Absent for
   * a member, and for a host without `browser-profiles-v1`.
   */
  onManageBrowserProfiles?: ((trigger: HTMLElement) => void) | undefined;
  /** Opens the notification settings at a server, where the user changes the level of its agents. */
  onOpenNotificationSettings?: ((serverId: string, trigger: HTMLElement) => void) | undefined;
  agent: AgentProfile | undefined;
  agents: AgentProfile[];
  /**
   * The agents that the composer offers for a mention. Absent means `agents`. A hidden agent gets no
   * messages, so the desktop leaves it out; the timeline still names it from `agents`.
   */
  mentionAgents?: AgentProfile[] | undefined;
  availableRoutineIds?: readonly string[] | undefined;
  /** The agent's routines, for the chat card of a routine the agent created or changed. */
  routines?: readonly RoutineFields[] | undefined;
  modelOptions: ClientAgentModelOption[];
  messages: readonly AgentMessage[];
  messageReferences?: Record<string, AgentMessage> | undefined;
  /** The quoted originals that the host no longer has. Their replies show a note in place of the quote. */
  missingMessageReferences?: Readonly<Record<string, true>> | undefined;
  unreadCount: number;
  firstUnreadMessageId: string | null;
  loaded: boolean;
  hasOlder?: boolean | undefined;
  /** The messages above the loaded page, for the scroll rail. Absent when the host does not count them. */
  unloadedHistory?: UnloadedHistory | undefined;
  discontinuous?: boolean | undefined;
  loadingOlder?: boolean | undefined;
  olderError?: string | null | undefined;
  activeTurnId: string | null | undefined;
  /** An ended turn whose subagents still work. Stop shows for it, as for a running turn. */
  subagentTurnId?: string | null | undefined;
  activityDetail?: string | undefined;
  /** A tool step of the running turn still runs, so a long silence is work, not a wait for the provider. */
  activityRunning?: boolean | undefined;
  /** What the running tool step does, as the host's `turn-progress` names it, for the agent's avatar. */
  activityKind?: string | undefined;
  /**
   * When the background work of the agent's chat (`null`) or of a thread started, in epoch
   * milliseconds, while it still runs after its turn ended. The provider starts a turn when it ends.
   */
  backgroundWorkSince?: ((taskId: string | null) => number | undefined) | undefined;
  /** The host's progress lines of the newest turns, by turn, for the steps of each turn. */
  turnStepLines?: TurnStepLines | undefined;
  skillsMarketplaceOpen?: boolean | undefined;
  /**
   * True while a surface that can add or remove one of the host's MCP servers is open: the server
   * settings and the marketplace, where a plugin installs its app. The composer reads the
   * list again when the last of them closes, so a server added there can be tagged without a
   * restart.
   */
  mcpSettingsOpen?: boolean | undefined;
  globalOverlayOpen: boolean;
  settingsRequest: AgentSettingsRequest | null;
  messageFocusRequest: { agentId: string; messageId: string; nonce: number } | null;
  queue: QueueSnapshot | undefined;
  /** The workers that each chat of the agent started, and the parent of a worker's chat. */
  lineage?: ConversationLineage | undefined;
  /** The agent's open waits. Absent where the host does not keep them. */
  waits?: readonly AgentWait[] | undefined;
  /** The agent's threads. Absent where the host keeps only the agent's own chat. */
  threads?: ConversationThreads | undefined;
  browserTabs: BrowserTab[];
  activeBrowserTabId: string | null;
  browserVisibilitySuspended: boolean;
  /**
   * The workspace content is covered by a panel above it, the Usage report today.
   * The conversation stays mounted, so its document-level keyboard listeners are
   * still registered; `inert` on the covered markup does not reach them.
   */
  workspaceCovered?: boolean | undefined;
  browserControlState: BrowserControlState;
  /** Optional browser stream adapter for a non-Electron client. */
  browserRuntime?: BrowserViewRuntime | undefined;
  server: ServerSummary | undefined;
  /**
   * The response style of the server (Server settings → Personality). A "natural" server shows what
   * the agent says between its steps as messages of their own. Undefined until the host answers.
   */
  responseStyle?: ResponseStyle | undefined;
  presence: TeamPresenceSnapshot;
  currentUserEmail: string;
  /**
   * The chat color on the reader's account, or null for none. Undefined when the account service is
   * from before chat colors; then the reader's member on the server gives it.
   */
  currentUserChatColor?: AvatarColor | null | undefined;
  /**
   * Is the stamped sender of a message the reader? Only another person's message draws a face and a
   * name; a message with no sender is the reader's own, as every message was before senders.
   */
  isOwnSender: (senderId: string) => boolean;
  browserEnabled?: boolean | undefined;
  /** Settings → General sends links in chats to the built-in browser, when it shows. */
  openLinksInBrowser?: boolean | undefined;
  remoteDesktopEnabled?: boolean | undefined;
  remoteDesktopSessionActive: boolean;
  remoteDesktopVisible: boolean;
  prompt: Extract<AgentEvent, { type: "prompt" }> | undefined;
  /**
   * The interactive block of `prompt`'s message, when the agent asked with one. The prompt then draws
   * as the block's card; without it, as the prompt's questions.
   */
  promptUiBlock?: ConversationUiBlock | undefined;
  approval: Extract<AgentEvent, { type: "approval" }>["approval"] | undefined;
  /** A usage limit holds the agent's queued message on this computer. The chat asks where to send it. */
  usageLimitAsk?: UsageLimitAskCardProps | undefined;
  /** Whether a usage limit holds this model and account now. Absent for a joined server. */
  usageLimited?: ((choice: AgentModelChoice) => boolean) | undefined;
  /** Whether a provider error holds this model and account now, for the backup models page. */
  providerFailed?: ((choice: AgentModelChoice) => boolean) | undefined;
  /** The takeover of the open thread: of a side thread while one is open, else of the agent's own chat. */
  browserTakeover: BrowserTakeoverRequest | undefined;
  /** Opens an agent. With `tabId`, the agent opens at that thread tab, not at the tab it showed last. */
  onSelectAgent: (agentId: string, tabId?: string) => void;
  /**
   * What stops each agent in its own chat: a question, an approval, a browser takeover or a usage
   * limit. The waiting block names it for each agent that this agent asked.
   */
  agentWaits?: Record<string, SidebarAgentWait> | undefined;
  /** The page of the browser takeover in each agent's own chat, by agent. "Take over" in the waiting block opens it. */
  agentTakeoverTabIds?: Record<string, string> | undefined;
  onUpdateAgent: (agentId: string, updates: Omit<UpdateAgentInput, "agentId">) => Promise<void>;
  onSetAgentAvatar: (agentId: string, image: AvatarImageInput | null) => Promise<void>;
  /**
   * Sends one message. `clientMessageId` names it for the host, so a retry with the same id
   * returns the first receipt; the answer carries the host's id for the message, or why it failed.
   * `voiceRecordingDraftId` names what the user said, when a voice turn sends the message.
   */
  onSendMessage: (
    body: string,
    attachmentDraftIds: string[],
    replyToMessageId: string | null,
    target?: ConversationTarget,
    clientMessageId?: string,
    voiceRecordingDraftId?: string,
    createArtifact?: boolean,
    queueOnly?: boolean,
  ) => Promise<SendMessageResult>;
  onMarkRead: () => Promise<void>;
  /** Marks an agent message and the messages after it unread. Without it, the message menu has no such item. */
  onMarkUnread?: ((messageId: string) => Promise<void>) | undefined;
  /**
   * Deletes a message after the reader confirms. A failure throws, and the dialog shows it. Without it,
   * the message menu has no Delete item.
   */
  onDeleteMessage?: ((messageId: string) => Promise<void>) | undefined;
  /** Whether the reader can delete a message. Without it, every finished message can. */
  canDeleteMessage?: ((message: AgentMessage) => boolean) | undefined;
  /**
   * The pinned messages of the agent's chats on the host. Absent where the host cannot pin: the header
   * then has no pin button, and the message menu has no Pin item.
   */
  messagePins?: ConversationMessagePins | undefined;
  /**
   * The open channels that a message of this agent chat can go to. Each one opens with the text in its
   * composer. Without it, the message menu has no such item.
   */
  sendToChannel?:
    | { channels: { id: string; name: string }[]; onSend: (channelId: string, text: string) => void }
    | undefined;
  onLoadOlder?: (() => void) | undefined;
  onLoadLatest?: (() => Promise<void>) | undefined;
  onSearchMessages?: ((query: string) => Promise<{ messageIds: string[]; total: number }>) | undefined;
  /** Finds side thread messages for the `@` list. Absent when the host cannot name the thread of a message. */
  onSearchThreads?: ((query: string) => Promise<ComposerThreadMessageMatch[]>) | undefined;
  onOpenSearchMessage?: ((messageId: string) => Promise<void>) | undefined;
  onTypingChange: (agentId: string, typing: boolean) => void;
  onAnswerPrompt: (answers: Record<string, string[]>, options?: PromptAnswerOptions) => Promise<boolean>;
  onPromptResolutionPresented?: ((agentId: string, turnId: string, requestId: string | number) => void) | undefined;
  onRespondToApproval: (decision: "accept" | "decline") => Promise<boolean>;
  /**
   * Moves an agent at Ask first to Full access and accepts the request in hand. Absent at any other
   * level, and where the user may not change the agent's Permissions.
   */
  onAlwaysAllowApproval?: (() => Promise<boolean>) | undefined;
  /** "Always allow" on the approval card of the open side thread, with the same rules as the agent's chat. */
  onAlwaysAllowThreadApproval?: (() => Promise<boolean>) | undefined;
  /**
   * Whether this agent acts without asking at Full access. Unknown while a remote host has not
   * answered. Together with the agent's access it gives the Permissions level.
   */
  agentAutoApproves?: boolean | undefined;
  /** Whether a joined server's host answered with the agent's backup models: owners and admins only. */
  remoteBackupModelsLoaded?: boolean | undefined;
  /** Whether a joined server's host answered with the agent's plan card setting: owners and admins only. */
  remotePlanCardLoaded?: boolean | undefined;
  /** Whether a joined server's host answered with the agent's Computer Use setting: owners and admins only. */
  remoteComputerUseLoaded?: boolean | undefined;
  /** Whether a joined server's host answered with the agent's new chat setting: owners and admins only. */
  remoteNewChatLoaded?: boolean | undefined;
  /** Whether a joined server's host answered with the agent's busy-message mode: owners and admins only. */
  remoteBusyMessageModeLoaded?: boolean | undefined;
  /**
   * The default an agent without its own busy-message setting follows: this computer's for a local
   * agent, the host's for an agent of a joined server.
   */
  defaultBusyMessageMode?: BusyMessageMode | undefined;
  /** The account defaults an agent without its own value follows. Local agents only. */
  agentDefaults?: AgentDefaults | undefined;
  /** The app memory cap. Local agents only. */
  agentMemoryLimit?: number | undefined;
  /** Writes the agent's Permissions level. Absent where the user may not change it. */
  onUpdateAgentPermissions?: ((input: UpdateAgentAdminSettingsInput) => Promise<void>) | undefined;
  /** Starts a new chat with the agent. Absent when its host does not serve `context-reset-v1`. */
  onClearAgentContext?: (() => Promise<void>) | undefined;
  /** "Delete history" of the agent's own chat. Only this computer has it. */
  onDeleteAgentHistory?: (() => Promise<void>) | undefined;
  /** Compacts the agent's context now. The context ring offers it only where Pokebots compacts. */
  onCompactAgentContext?: (() => Promise<void>) | undefined;
  /** Answers `browserTakeover`. */
  onRespondToBrowserTakeover: (decision: "complete" | "cancel", options?: PromptAnswerOptions) => Promise<boolean>;
  onCancelQueuedMessage: (deliveryId: string) => void;
  onCancelWait?: ((waitId: string) => void) | undefined;
  onSteerQueuedMessage: (deliveryId: string) => void;
  /**
   * Puts a queued message first and stops the turn, for an agent whose provider cannot steer.
   * Absent where the host does not offer it.
   */
  onSendQueuedMessageNow?: ((deliveryId: string) => void) | undefined;
  onUpdateQueuedMessage: (
    deliveryId: string,
    text: string,
    keepAttachmentIds: string[],
    attachmentDraftIds: string[],
    target?: ConversationTarget,
  ) => Promise<boolean>;
  onReorderQueue: (deliveryIds: string[]) => void;
  onActivateBrowserTab: (tabId: string) => void;
  onCloseBrowserTab: (tabId: string) => void | Promise<void>;
  onOpenRemoteDesktop: (serverId: string, trigger: HTMLElement) => Promise<void>;
  onStop: () => void;
}

/** `messageId` is the conversation message the host stored: the delivery id of the receipt. */
/** `reference`: the failure's support reference, when it has one. */
export type SendMessageResult = { messageId: string } | { error: string; reference?: string | null };

/**
 * A joined server can return a new thread without a delivery id. In that case, `messageId` is
 * empty and the thread matches the saved message by content.
 */
export type ThreadSendResult =
  | { messageId: string; startedTaskId?: string | undefined }
  | { error: string | null; reference?: string | null };

export interface ComposerDraft {
  text: string;
  attachments: DraftAttachment[];
  replyToMessageId: string | null;
  /** This send asks Claude for one claude.ai artifact. It clears when the message leaves the box. */
  createArtifact?: boolean;
}

/**
 * What the file preview panel is showing. A shared or workspace file is named by its path, which
 * the main process reads; an attachment is named by its record, because its bytes arrive over
 * `previewUrl` and "open externally" goes through the attachment handler instead of a path.
 */
type SidebarFilePreviewSource =
  | { kind: "shared"; path: string }
  /**
   * `agentId` is the agent whose workspace holds the path. In a channel it is the agent that wrote
   * the link, not the channel. `folder` is the folder view the file was opened from, so the panel
   * can go back to it.
   */
  | { kind: "workspace"; agentId: string; path: string; folder?: string | undefined }
  | { kind: "attachment"; attachment: AttachmentSummary };

export type SidebarFilePreview =
  | { ownerAgentId: string; source: SidebarFilePreviewSource; preview: FilePreview; directory?: undefined }
  | {
      ownerAgentId: string;
      source: { kind: "workspace-folder"; agentId: string; path: string };
      preview: null;
      directory: WorkspaceDirectory;
    };

/**
 * What the right side of a chat shows. Each side panel pane is a mode with the same name, so a new
 * pane in `SIDE_PANEL_PANES` is a mode too.
 */
export type RightPanelMode =
  | "none"
  /** The side panel with no open pane. It lists the panes it can open. */
  | "side-panel"
  | SidePanelPane
  /** The browser over the window, outside the side panel. */
  | "browser-expanded"
  /** The browser in picture in picture, outside the side panel. */
  | "browser-pip"
  | "file-preview"
  /** A side thread in the side panel, beside the agent's own chat. */
  | "thread";

export type { SidePanelPane };

/**
 * Reads and changes the pins of an agent: the pins of all its chats in one list. Each call resolves
 * with the new list. `subscribe` calls `changed` when a pin of the agent changes on the host, also a
 * pin of the agent itself, and returns the stop.
 */
export interface ConversationMessagePins {
  list: (agentId: string) => Promise<import("@pokebots/contracts/ipc").PinnedMessagesSnapshot>;
  set: (
    input: import("@pokebots/contracts/ipc").SetMessagePinnedInput,
  ) => Promise<import("@pokebots/contracts/ipc").PinnedMessagesSnapshot>;
  subscribe: (agentId: string, changed: () => void) => () => void;
}

/**
 * The threads of the active agent. A side thread is a task of the host; the agent's own chat is the
 * main thread. Each action applies to the open thread.
 */
export interface ConversationThreads {
  draftRunOn?: string | null | undefined;
  /** Active tasks, including background tasks without an open tab. */
  background?: readonly AgentTask[];
  header: ThreadHeaderProps;
  /** The side threads with a tab in the side panel. */
  side: SideThreads;
  /** The open side thread, or null for a new thread. Undefined while the agent's own chat is open. */
  open: AgentTask | null | undefined;
  /** The open thread, while it starts. `open` is null then. */
  starting?: StartingThreadView | undefined;
  /** Present while a new thread or a thread that starts is open. */
  starts?: ThreadStarts | undefined;
  /** One id for the view of the open side thread. It stays when a thread that starts gets its task. */
  viewId?: string | undefined;
  /** All side threads of the agent that the host lists, also the closed ones. */
  tasks: readonly AgentTask[];
  /** How many side threads of the agent can run at the same time. */
  limit: number;
  /** The side threads that run a turn now. */
  running: number;
  /** The conversation of the open side thread, when it loaded. */
  conversation: ConversationSnapshot | undefined;
  /** The open side thread has messages before the loaded ones. */
  olderMessages: AgentThreadOlderMessages | undefined;
  /** The open side thread shows a part around an old message, and its latest messages are not loaded. */
  newerMessages: AgentThreadOlderMessages | undefined;
  /** The approval that the open side thread's turn waits for. */
  approval: AgentApproval | undefined;
  /** The thread takes files. Only this computer sends them: `agent-tasks-v1` carries text only. */
  acceptsFiles: boolean;
  /** A message of a side thread can reply to another message of it: this computer, or `agent-thread-replies-v1`. */
  acceptsReplies: boolean;
  /**
   * `attachmentDraftIds` are the files that the text names. `replyToMessageId` is the message of the open
   * thread that the message replies to; a new thread has no message to reply to.
   */
  onSend: (
    text: string,
    attachmentDraftIds: string[],
    replyToMessageId?: string | null,
    createArtifact?: boolean,
    queueOnly?: boolean,
    /** Tab: the message goes into the running turn, as Steer on its queue row does. */
    steer?: boolean,
  ) => Promise<boolean>;
  /** Sends a message with a caller-owned `clientMessageId` for optimistic pending-send tracking. */
  onDeliver?: (
    text: string,
    attachmentDraftIds: string[],
    replyToMessageId?: string | null,
    createArtifact?: boolean,
    queueOnly?: boolean,
    steer?: boolean,
    clientMessageId?: string,
  ) => Promise<ThreadSendResult>;
  onStop: () => void;
  /**
   * Present while a side thread or a new thread is open and the host lets a thread run on its own model:
   * this computer, or `agent-thread-runtime-v1`. The model picker of the thread then changes this thread
   * only. Missing where the host changes the model of the whole agent only.
   */
  runtime?: ThreadRuntimeControl | undefined;
  /**
   * Where the session in view runs: the open side thread, the new thread, or the agent's own chat when no
   * thread is open. Missing where the host cannot place sessions.
   */
  placement?: ThreadPlacement | undefined;
  /** Stops any side thread of the agent by its task id. Missing where the host cannot stop a thread. */
  onStopTask?: ((taskId: string) => void) | undefined;
  /** The person sees the open side thread through this message. */
  onRead: (messageId: string) => void;
  /** The messages of a side thread that this person has not read. Absent where the host does not count them. */
  unreadCount?: ((taskId: string) => number) | undefined;
  onRespondApproval: (decision: "accept" | "decline", options?: PromptAnswerOptions) => Promise<boolean>;
  /** The context of the open side thread, when its provider reported it. */
  contextState: AgentContextState | undefined;
  /** Missing when the host cannot compact a side thread. */
  onCompactContext?: (() => Promise<void>) | undefined;
  /** Missing when the host cannot move a queued message to a new thread. */
  onRunQueuedMessage?: ((deliveryId: string) => void) | undefined;
  /**
   * Custom: closes the new thread and starts one with another agent, whose chat opens. Missing when no
   * new thread is open, or where the header shows only this agent's tabs.
   */
  onChangeDraftAgent?: ((agentId: string) => void) | undefined;
  /** The actions of the queue of a side thread. Missing when the host sends no queue of a thread. */
  queueActions?: ThreadQueueActions | undefined;
  /**
   * Copies a conversation through an agent answer into a new thread, and opens it: the agent's own
   * chat when `sourceTaskId` is null, or a side thread. Resolves true when the branch opened. Missing
   * when the host cannot branch.
   */
  onBranch?: ((sourceTaskId: string | null, messageId: string) => Promise<boolean>) | undefined;
  /** Deletes a message of the side thread `taskId`. Missing when the host cannot delete messages. */
  onDeleteMessage?: ((taskId: string, messageId: string) => Promise<void>) | undefined;
  /** Where a side thread came from, when it is a branch. Undefined for a thread that is no branch. */
  branchSource: (task: AgentTask) => ConversationBranchSource | undefined;
  /**
   * The action that opens the side thread where a routine runs, by routine id. Undefined when the
   * list has no open thread of the routine: a host that does not send the routine of a thread, or a
   * routine that did not run since it got its thread.
   */
  routineThread: (routineId: string) => (() => void) | undefined;
  /**
   * Opens the side thread where a routine runs, for example after a test run. It reads the list again
   * when the thread is not in it. Resolves false when the routine has no open thread.
   */
  onOpenRoutineThread: (routineId: string) => Promise<boolean>;
  /**
   * Opens the routine's side thread at the message of a run. Resolves false when the run is not in
   * that thread: the run was in the agent's chat.
   */
  onOpenRoutineRun: (routineId: string, messageId: string) => Promise<boolean>;
  /** The message that a side thread scrolls to once, after a click on "Branched from". */
  focusMessage: { taskId: string; messageId: string; nonce: number } | null;
  /**
   * Opens a chat of the agent at a message and marks it: the agent's own chat when `taskId` is null,
   * else a side thread, also an archived one. A side thread that does not hold the message reads the
   * part of the thread around it in one read, before its tab opens. A thread in the side panel stays
   * there. Resolves false, with no tab change, when the chat does not have the message, the thread is
   * deleted, or its delete waits for the end of the Undo time.
   */
  onOpenMessage: (taskId: string | null, messageId: string) => Promise<boolean>;
}

/** A new thread whose first message left the message box, before the host knows of the thread. */
interface StartingThreadView {
  /** The id of the thread until the host answers. No request to the host can name it. */
  id: string;
  title: string;
  /** The host refused the start. The first message shows why. */
  failed: boolean;
}

/** Starts a thread on screen at once, and on the host in the background. */
export interface ThreadStarts {
  /** Shows the thread of a first message. Gives the id that it has until the host answers. */
  begin: (text: string, clientMessageId: string) => string;
  /** Sends a message to the thread `startId`. The first one starts it and gives `startedTaskId`. */
  deliver: (
    startId: string,
    text: string,
    attachmentDraftIds: string[],
    replyToMessageId?: string | null,
    createArtifact?: boolean,
    queueOnly?: boolean,
    steer?: boolean,
    clientMessageId?: string,
  ) => Promise<ThreadSendResult>;
  /** The thread takes the id of its task. Move its messages and its draft in the same step. */
  finish: (startId: string) => void;
  /** The user took the first message back: the thread is a new thread again. */
  cancel: (startId: string) => string | undefined;
}

/** A model choice for a thread. An account sets it, null gives the choice back to the agent, and none keeps it. */
type ThreadRuntimeChoice = Omit<AgentTaskRuntime, "providerAccountId"> & { providerAccountId?: string | null };

/** The model of the open thread, and the action that changes it. */
export interface ThreadRuntimeControl {
  /** The thread's own choice, or null while it follows its agent. */
  current: AgentTaskRuntime | null;
  pending?: AgentTaskRuntime | null;
  /** The user can choose the provider account of this thread. */
  accountChoice: boolean;
  onInherit?: () => void;
  onUndo?: () => void;
  /** Changes the open thread, or the new thread before its first message. Resolves false when refused. */
  onChange: (runtime: ThreadRuntimeChoice) => Promise<boolean>;
}

/** The actions of the queue of a side thread, as in the agent's own chat. An edit goes through the message box. */
interface ThreadQueueActions {
  cancel: (deliveryId: string) => void;
  /** Gives a queued message to the running turn of `task`. */
  steer: (task: AgentTask, deliveryId: string) => void;
  /** Orders the queued messages of the thread `taskId`. */
  reorder: (taskId: string, deliveryIds: string[]) => void;
}

/** The source of a branch: the agent's own chat, a side thread, or a side thread that was deleted. */
export interface ConversationBranchSource {
  throughMessageId: string;
  /** The title of the source thread. Null for the agent's own chat, which shows the agent's name. */
  title: string | null;
  deleted: boolean;
  /** Opens the source at the message that the branch came from. */
  onOpen: () => void;
}

/** The side threads in the side panel. Each shows beside the agent's own chat. */
interface SideThreads {
  /** In tab order. */
  tabs: readonly ThreadItem[];
  /** A thread of a tab, with the actions of its own message box. Undefined when the thread is gone. */
  thread: (id: string) => SideThread | undefined;
  /** Moves a chat tab to the side panel. */
  onToSide: (id: string) => void;
  /** Moves a side panel tab back to the chat tabs, and opens it there. */
  onToChat: (id: string) => void;
  onClose: (id: string) => void;
  onMove: (id: string, index: number) => void;
}

/** A side thread in the side panel. Each action applies to this thread. */
/**
 * What a send to this session checks first: it reads the machines again, then tells whether the
 * session can run where it runs now. Never moves: the caller asks the person and moves home only
 * on an explicit choice.
 */
export interface ThreadSendGuard {
  /**
   * Reads the machines again and checks the machine that this session runs on. `ok` when it runs
   * on the home or on an online machine. Otherwise names the machine that cannot run it now:
   * `offline` for one that is off, `removed` for one that the host no longer lists.
   */
  check: () => Promise<{ ok: true } | { ok: false; reason: "offline" | "removed"; machine: string }>;
  /** Moves this session to the home. Gives true when it now runs there. Moves nowhere else. */
  moveHome: () => Promise<boolean>;
}

/**
 * The Run on menu of one session: the machines that the member may choose, and the machine that the
 * session runs on now. Missing where the host cannot place sessions.
 */
export type ThreadPlacement = ComposerRunOnProps & {
  /**
   * The row shows this agent: read its machines once (a fresh or running read is shared), and again slowly
   * or after a failure while the row stays. Gives the function that ends the watch.
   */
  onWatch: () => () => void;
  /** The send guard of this session. Missing where the host cannot place sessions. */
  sendGuard?: ThreadSendGuard | undefined;
};

export interface SideThread {
  task: AgentTask;
  /** Where this thread runs. Missing where the host cannot place sessions. */
  placement?: ThreadPlacement | undefined;
  conversation: ConversationSnapshot | undefined;
  /** The thread has messages before the loaded ones. */
  olderMessages: AgentThreadOlderMessages | undefined;
  /** The thread shows a part around an old message, and its latest messages are not loaded. */
  newerMessages: AgentThreadOlderMessages | undefined;
  /** The message that the thread scrolls to once, after a pin opened it. */
  focusMessage: { messageId: string; nonce: number } | undefined;
  approval: AgentApproval | undefined;
  onSend: (
    text: string,
    attachmentDraftIds: string[],
    replyToMessageId?: string | null,
    createArtifact?: boolean,
    queueOnly?: boolean,
    /** Tab: the message goes into the running turn, as Steer on its queue row does. */
    steer?: boolean,
  ) => Promise<boolean>;
  /** Sends a message with a caller-owned `clientMessageId` for optimistic pending-send tracking. */
  onDeliver?: (
    text: string,
    attachmentDraftIds: string[],
    replyToMessageId?: string | null,
    createArtifact?: boolean,
    queueOnly?: boolean,
    steer?: boolean,
    clientMessageId?: string,
  ) => Promise<ThreadSendResult>;
  onStop: () => void;
  onRead: (messageId: string) => void;
  onRespondApproval: (decision: "accept" | "decline", options?: PromptAnswerOptions) => Promise<boolean>;
  contextState: AgentContextState | undefined;
  onCompactContext?: (() => Promise<void>) | undefined;
}
