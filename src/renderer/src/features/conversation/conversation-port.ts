import type { DeleteSharedTableInput, PokebotsDesktopApi, SharedTable } from "@pokebots/contracts/ipc";

/**
 * What the conversation domain reaches in main: agent and direct message pages, sends, reads,
 * shared tables, and the browser seams a view takes when no runtime is injected.
 */
export interface ConversationPort {
  /** A chat window opens the page of a browser takeover in the main window. */
  dynamicIsland: Pick<PokebotsDesktopApi["dynamicIsland"], "openBrowserTakeover">;
  agent: Pick<
    PokebotsDesktopApi["agent"],
    | "addPreviewPage"
    | "readAgentSessionSettings"
    | "listAgentNotificationLevels"
    | "askSideQuestion"
    | "saveSkillSuggestion"
    | "setAgentSessionSetting"
    | "resetAgentSessionSetting"
    | "onScopedEvent"
    | "deleteConversationMessage"
    | "deleteTable"
    | "listMemories"
    | "listPinnedMessages"
    | "listRoutines"
    | "listTables"
    | "markConversationRead"
    | "markConversationUnread"
    | "readConversationPage"
    | "readConversationPreview"
    | "readSavedConversationPage"
    | "releaseFilePreview"
    | "searchConversationMessages"
    | "sendMessage"
    | "setMessagePinned"
    | "withdrawFeedback"
  >;
  browser: Pick<
    PokebotsDesktopApi["browser"],
    | "capturePreview"
    | "finishLocalSignIn"
    | "onLiveViewEvent"
    | "openLocalSignIn"
    | "sendLiveViewInput"
    | "startLiveView"
    | "stopLiveView"
  >;
  servers: Pick<
    PokebotsDesktopApi["servers"],
    | "listDirectThreads"
    | "markDirectRead"
    | "onDirectMessage"
    | "onDirectTyping"
    | "readDirectConversationPage"
    | "sendDirectMessage"
    | "setDirectTyping"
  >;
  storage: Pick<PokebotsDesktopApi["storage"], "openLocation">;
  /** The reader's level for each agent of a joined server, which decides what Delete offers. */
  hostAdmin: Pick<PokebotsDesktopApi["hostAdmin"], "getAgentAccess">;
  browserDock: Pick<PokebotsDesktopApi["browserDock"], "publishPresentation" | "onAction" | "onShown">;
}

/** Read on each call: tests and stories replace `window.pokebots` per case. */
export function conversationPort(): ConversationPort {
  return window.pokebots;
}

/** Cleanup can run after IPC shuts down; process shutdown also frees these in-memory pages. */
export function releaseFilePreviewPage(pageUrl: string | undefined): void {
  if (!pageUrl) return;
  void conversationPort()
    .agent.releaseFilePreview(pageUrl)
    .catch(() => undefined);
}

/** The tables every agent shares. The web client reaches them on the host through the Team API. */
export interface SharedTableCalls {
  listTables(): Promise<SharedTable[]>;
  deleteTable(input: DeleteSharedTableInput): Promise<void>;
}
