import type {
  AgentNotificationLevelsSnapshot,
  AgentSessionSettings,
  AskSideQuestionInput,
  AttachmentSummary,
  FilePreview,
  PokebotsDesktopApi,
  ResetAgentSessionSettingInput,
  SaveSkillSuggestionInput,
  SaveSkillSuggestionResult,
  SetAgentSessionSettingInput,
  TestRoutineInput,
  WithdrawFeedbackResult,
} from "@pokebots/contracts/ipc";
import type { VoiceDraftInput } from "@pokebots/contracts/team-protocol/live-voice-draft-v1";
import type { PullInput, PullResult } from "@pokebots/contracts/team-protocol/pulls-v1";
import type { GeminiLivePort } from "@pokebots/team-client/gemini-live-call";
import type { createManagedVoiceClient } from "@pokebots/team-client/managed-voice";
import type { AttachmentMediaSource } from "@pokebots/ui/features/conversation/AttachmentCards";
import type { AgentSkillCalls, SkillCatalogCalls } from "../../skills-port";
import type { AgentTemplatePublishCalls } from "../agent-templates/agent-templates-port";
import type { BrowserProfileCalls } from "../browser/browser-profiles-port";
import type { DeviceCalls } from "../device/device-port";
import type { FilesPort } from "../files/files-port";
import type { ShiplyCalls } from "../shiply/shiply-port";
import type { AgentFoldersApi, AgentInstructionsApi } from "./agent-folders-port";
import type { SharedTableCalls } from "./conversation-port";
import type { ConversationProps } from "./conversation-types";
import type { AgentMemoriesApi } from "./memories-port";
import type { EventRoutinesApi } from "./routine-webhooks-api";
import type { AgentRoutinesApi, RoutineResultsCalls } from "./routines-port";
import type { CodexLivePort } from "./stores/codex-live-conversation-store";

export interface ConversationRuntime {
  agent: Pick<
    PokebotsDesktopApi["agent"],
    | "discardDraftAttachment"
    | "importAttachmentData"
    | "downloadAttachments"
    | "editQueuedMessage"
    | "listInstalledSkills"
    | "listMcpServers"
    | "listWorkspaceDirectory"
    | "onAttachmentImport"
    | "openAttachment"
    | "openSharedFile"
    | "openWorkspaceFile"
    | "previewSharedFile"
    | "previewWorkspaceFile"
    | "respondToBrowserSecret"
    | "setMessageReaction"
  > &
    // A joined server's sign-in link that the host relays. Absent, a link opens with `openUrl`.
    Partial<Pick<PokebotsDesktopApi["agent"], "openMessageLink" | "pasteMessageLink" | "cancelMessageLink">> &
    // The progress and stop of an attachment download from a joined server. Absent, a card shows no progress.
    Partial<Pick<PokebotsDesktopApi["agent"], "stopAttachmentDownload" | "onAttachmentDownload">> &
    // Retry and remove of a failed file import. Absent, a failed upload chip has only its remove button.
    Partial<Pick<PokebotsDesktopApi["agent"], "retryAttachmentImport" | "discardAttachmentImport">> &
    // The Photos grid of macOS. Absent, the "+" menu has no Photos item.
    Partial<Pick<PokebotsDesktopApi["agent"], "chooseAttachments">>;
  browser: Pick<
    PokebotsDesktopApi["browser"],
    | "capturePreview"
    | "closePictureInPicture"
    | "navigate"
    | "onPictureInPictureEvent"
    | "open"
    | "openPictureInPicture"
    | "reload"
    | "stop"
    | "setColorScheme"
    | "releaseControl"
    | "setVisible"
    | "startTeach"
    | "stopTeach"
    | "takeControl"
  >;
  voice: Pick<
    PokebotsDesktopApi["voice"],
    | "getSettings"
    | "getServer"
    | "onModelStatus"
    | "prepareModel"
    | "transcribe"
    | "startStream"
    | "appendStream"
    | "finishStream"
    | "cancelStream"
    | "onStreamTranscript"
  >;
  openUrl: PokebotsDesktopApi["openUrl"];
  chatPullCalls?: ((input: PullInput) => Promise<PullResult>) | undefined;
  /** The Shiply devices of this member on the connected host. Absent, the host does not serve `shiply-v1`. */
  shiplyCalls?: ShiplyCalls | undefined;
  /** Asks the connected host a side question. Absent, the host does not serve `side-question-v1`. */
  askSideQuestion?: ((input: AskSideQuestionInput) => Promise<string>) | undefined;
  /**
   * Codex live voice of the connected host. Absent, the host does not serve `live-voice-v1` or the
   * user did not turn live voice on in this browser.
   */
  liveVoice?: CodexLivePort | undefined;
  geminiLive?: GeminiLivePort | undefined;
  managedVoice?:
    | {
        accountId: string;
        calls: ReturnType<typeof createManagedVoiceClient>;
        dictation: () => boolean;
        localDictation?: () => boolean;
      }
    | undefined;
  /**
   * The connected host takes live voice for a side thread (`live-voice-thread-v1`). Without it, a side
   * thread has no live voice: an older host would send the speech to the agent's own chat.
   */
  reserveLiveThread?: ((input: VoiceDraftInput) => Promise<string>) | undefined;
  liveVoiceThreads?: boolean | undefined;
  /** The marketplace skills catalog that gives the agent's skills their descriptions and icons. */
  skillCatalog?: SkillCatalogCalls | undefined;
  /** Remove on a feedback thank-you card. Absent, the host does not serve `feedback-withdraw-v1`. */
  withdrawFeedback?: ((input: { agentId: string; messageId: string }) => Promise<WithdrawFeedbackResult>) | undefined;
  /** Save on a skill question. Absent, the host does not serve `skill-learning-v1`. */
  saveSkillSuggestion?: ((input: SaveSkillSuggestionInput) => Promise<SaveSkillSuggestionResult>) | undefined;
  previewAttachment?: (attachment: AttachmentSummary) => Promise<FilePreview>;
  /** Loads attachment images and media for a client that gets no `previewUrl`. */
  attachmentMedia?: AttachmentMediaSource;
  /**
   * The HTML of a visual reply page, for a client that has no page URL. Only the browser client
   * has it: the frame shows the page as `srcdoc`, which the desktop renderer policy would block.
   */
  visualPage?: (attachment: AttachmentSummary) => Promise<string>;
  importFiles?: (files: File[]) => Promise<void>;
  cancelImportFiles?: () => Promise<void>;
  /**
   * The browser profile calls of a host that serves `browser-profiles-v1`, for a client without the
   * desktop port. Any member reads tab labels; only an owner or admin gets the other calls.
   */
  browserProfiles?: BrowserProfileCalls | undefined;
  /** The agent routine calls of a client without the desktop port. */
  routines?: AgentRoutinesApi | undefined;
  /** An agent's memories, for a client without the desktop port. Any member who can open the agent reads them. */
  agentMemories?: AgentMemoriesApi | undefined;
  /** An agent's folders on a host that serves `agent-folders-v1` to this owner or admin. */
  agentFolders?: AgentFoldersApi | undefined;
  /** An agent's instruction file on a host that serves `agent-instructions-v1` to this owner or admin. */
  agentInstructions?: AgentInstructionsApi | undefined;
  /** Routine destinations on a host that serves `routine-results-v1` to this owner or admin. */
  routineResultCalls?: RoutineResultsCalls | undefined;
  /** The run command of a routine, from a host that serves `routine-run-command-v1` to this owner or admin. */
  routineRunCommand?: ((input: TestRoutineInput) => Promise<string>) | undefined;
  /** The memory cap of a host that serves `agent-memory-limit-v1` to this owner or admin. */
  agentMemoryLimit?: (() => Promise<number>) | undefined;
  /** The stored files of a host that serves `storage-v1`, for the Files pane and Agent settings > Files. */
  storageCalls?: FilesPort | undefined;
  /** The Device pane's calls, for a host that serves `device-view-v1`. Absent, the pane is hidden. */
  deviceCalls?: DeviceCalls | undefined;
  /**
   * The user's own notification level of each agent, for a client without the desktop port. Any member
   * can call it. The caller asks only a server that serves `agent-notification-levels-v1`.
   */
  agentNotificationLevels?: AgentNotificationLevelCalls | undefined;
  /** The host admin calls of a client without the desktop port. Absent, skills, tables and publishing are hidden. */
  admin?:
    | {
        skills: AgentSkillCalls;
        sharedTables: SharedTableCalls;
        agentTemplates: AgentTemplatePublishCalls;
        eventRoutines?: EventRoutinesApi | undefined;
        sessionSettings?:
          | {
              read(agentId: string): Promise<AgentSessionSettings>;
              set(input: SetAgentSessionSettingInput): Promise<AgentSessionSettings>;
              reset(input: ResetAgentSessionSettingInput): Promise<AgentSessionSettings>;
              subscribe?(agentId: string, listener: () => void): () => void;
            }
          | undefined;
      }
    | undefined;
}

/** Reads the user's own level of each agent. The notification settings are the one place that changes them. */
export interface AgentNotificationLevelCalls {
  list(): Promise<AgentNotificationLevelsSnapshot>;
  /** Calls `listener` with all levels after a change on any device of the user. Returns the unsubscribe. */
  subscribe?(listener: (levels: AgentNotificationLevelsSnapshot) => void): () => void;
}

export function conversationRuntime(props: Pick<ConversationProps, "runtime">): ConversationRuntime {
  return props.runtime ?? window.pokebots;
}
