import { agentProviderDescriptor, isKnownAgentProvider } from "@pokebots/contracts/agent-providers";
import { DEFAULT_AGENT_ACCESS } from "@pokebots/contracts/ipc";
import { Button, ConfirmDialog } from "@pokebots/ui";
import { AgentFolderDropOverlay, createAgentFolders } from "@pokebots/ui/features/conversation/AgentFolders";
import { MessageSelectionActions } from "@pokebots/ui/features/conversation/SelectionActions";
import { CoveredVoiceRecording } from "@pokebots/ui/features/conversation/VoiceRecordingMorph";
import { useText } from "@pokebots/ui/text";
import { Portal } from "@solidjs/web";
import { createEffect, createMemo, createSignal, Show } from "solid-js";
import { deviceQuoteShortcut } from "../../send-shortcut-preference";
import { agentFolderCalls } from "./agent-folders-port";
import { ConversationComposer } from "./ConversationComposer";
import { ConversationHeader } from "./ConversationHeader";
import { ConversationPanels } from "./ConversationPanels";
import { ConversationThread } from "./ConversationThread";
import { ConversationTimeline } from "./ConversationTimeline";
import { ConversationViewScopeContext, createConversationViewScope } from "./conversation-scope";
import type { ConversationProps } from "./conversation-types";
import { conversationOwnerId } from "./stores/composer-store";

const HISTORY_STATUS_DELAY_MS = 150;

/** @internal Keeps file-drag state active while the pointer moves between conversation descendants. */
function isDragLeavingConversation(currentTarget: HTMLElement, relatedTarget: EventTarget | null): boolean {
  return !(relatedTarget instanceof Node && currentTarget.contains(relatedTarget));
}

export function ConversationView(props: ConversationProps) {
  const scope = createConversationViewScope(props);
  const {
    agentReady,
    agentStarting,
    browserSidebarOpen,
    dropActive,
    filePreviewOpen,
    activeRightPanel,
    sidePanel,
    sidePanelOpen,
    singleSettingsPane,
    handleChatSearchShortcut,
    sendSelectionInstruction,
    quoteSelection,
    setConversationPanelElement,
    setDropActive,
    sidePanelWidth,
    submitting,
    sideThreadOpen,
    fastModeConfirmationOpen,
    managedVoiceNotice,
    confirmFastMode,
    cancelFastModeConfirmation,
    voicePhase,
    voiceLevels,
    voiceElapsedSeconds,
    stopVoiceRecording,
    cancelVoiceRecording,
  } = scope;
  const { t } = useText();
  // A memo: an effect runs again for each change of a source, also when its value stays the same. Each
  // update of the agents or of the server would then hide the status and start its delay again.
  const loadingHistoryFor = createMemo(() =>
    props.historyLoading && !props.historyLoadError && !sideThreadOpen() ? props.agent?.id : undefined,
  );
  const [historyStatusFor, setHistoryStatusFor] = createSignal<string>();
  createEffect(loadingHistoryFor, (agentId) => {
    setHistoryStatusFor(undefined);
    // Fast reads need no status. A switch cancels the previous chat's timer.
    if (!agentId) return;
    const timer = setTimeout(() => setHistoryStatusFor(agentId), HISTORY_STATUS_DELAY_MS);
    return () => clearTimeout(timer);
  });
  /**
   * Each view of the docked side panel makes the same room at the end of the chat, so a change to another tab
   * does not move the chat.
   */
  const sidePanelUsesBrowserWidth = () => {
    const mode = activeRightPanel();
    if (mode === "browser") return browserSidebarOpen();
    if (mode === "file-preview") return filePreviewOpen();
    return sidePanelOpen();
  };
  const folderCalls = agentFolderCalls();
  /**
   * A local agent in Workspace only mode can get a folder from a drop on the chat. With wider access a
   * folder gives it nothing new, except to a provider whose own file tools reach only its folders.
   * The desktop changes the folders of a local agent only; `agent-folders-v1` is used by the mobile app.
   */
  function folderDropAgent() {
    const agent = props.agent;
    if (!agent || props.server?.kind !== "local" || props.runtime) return undefined;
    if (isKnownAgentProvider(agent.provider) && agentProviderDescriptor(agent.provider).foldersInFullAccess)
      return agent;
    return (agent.access ?? DEFAULT_AGENT_ACCESS) === "workspace" ? agent : undefined;
  }
  const chatFolders = createAgentFolders(() => {
    const agent = folderDropAgent();
    return agent ? { agentId: agent.id, agentName: agent.name, calls: folderCalls } : undefined;
  });
  createEffect(
    () => props.globalOverlayOpen,
    (open) => {
      if (open) setDropActive(false);
    },
  );
  const noFiles = () => props.channel?.attachmentsHidden?.() === true;
  // The desktop preload imports every pasted file on the window, so a chat that takes no files stops
  // the paste before it gets there.
  createEffect(noFiles, (refuses) => {
    if (!refuses) return;
    const stop = (event: ClipboardEvent) => {
      if (!event.clipboardData?.types.includes("Files")) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("paste", stop);
    return () => document.removeEventListener("paste", stop);
  });
  return (
    <ConversationViewScopeContext value={scope}>
      <main
        ref={(element) => {
          setConversationPanelElement(element);
          // In the capture phase, because a folder dropped on the settings panel stops the drop there.
          element.addEventListener("drop", () => setDropActive(false), { capture: true });
        }}
        aria-label={t("conversation.view.label")}
        onKeyDown={handleChatSearchShortcut}
        class={[
          "conversation-panel",
          {
            "conversation-drop-active": dropActive(),
            "browser-panel-active": sidePanelUsesBrowserWidth(),
            "side-panel-docked": sidePanelOpen(),
            "side-panel-single-pane": singleSettingsPane(),
            "side-panel-maximized": sidePanelOpen() && sidePanel().maximized,
          },
        ]}
        style={`--settings-panel-width: ${sidePanelWidth()}px; --browser-panel-width: ${sidePanelWidth()}px; --side-panel-width: ${sidePanelWidth()}px`}
        onDragEnter={(event) => {
          if (!props.globalOverlayOpen && !noFiles() && event.dataTransfer?.types.includes("Files"))
            setDropActive(true);
        }}
        onDragOver={(event) => {
          if (!props.globalOverlayOpen && event.dataTransfer?.types.includes("Files")) {
            event.preventDefault();
            if (noFiles()) event.dataTransfer.dropEffect = "none";
          }
        }}
        onDragLeave={(event) => {
          if (isDragLeavingConversation(event.currentTarget, event.relatedTarget)) setDropActive(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          // Stopped here, so the preload does not import it either.
          if (noFiles()) return event.stopPropagation();
          // The desktop preload imports a dropped file; a client with its own runtime imports it here.
          if (props.runtime?.importFiles) void props.runtime.importFiles([...(event.dataTransfer?.files ?? [])]);
        }}
      >
        <MessageSelectionActions
          contextKey={conversationOwnerId(props)}
          // As the message box: a quote waits in the draft while the agent starts or its server reconnects.
          disabled={
            !conversationOwnerId(props) ||
            props.channel?.readOnly() === true ||
            submitting() ||
            !(agentReady() || agentStarting())
          }
          sendDisabled={!agentReady()}
          onSend={sendSelectionInstruction}
          onQuote={quoteSelection}
          quoteShortcut={deviceQuoteShortcut(props.platform)}
        />
        <Show when={dropActive()}>
          <Show
            when={folderDropAgent()}
            fallback={<div class="attachment-drop-overlay">{t("conversation.view.drop")}</div>}
          >
            {(agent) => (
              <AgentFolderDropOverlay
                agentName={agent().name}
                onDropFolders={(folders) => void chatFolders.drop(folders)}
              />
            )}
          </Show>
        </Show>
        <ConversationHeader />
        {props.notice}

        {/* A side thread covers the agent's own chat and its message box. They stay mounted, so the way
            back keeps their rows and scroll position and does not build the chat again. */}
        <ConversationTimeline />
        <Show when={historyStatusFor() && historyStatusFor() === loadingHistoryFor()}>
          <div class="conversation-history-status" role="status">
            {t("server.connection.loading", { name: props.agent?.name ?? "" })}
          </div>
        </Show>
        <Show when={!sideThreadOpen() && props.onRetryHistory && props.historyLoadError}>
          {(error) => (
            <div class="conversation-history-status" role="status">
              <span>{error()}</span>
              <Button type="button" variant="ghost" size="xs" onClick={() => props.onRetryHistory?.()}>
                {t("common.retry")}
              </Button>
            </div>
          )}
        </Show>
        <ConversationComposer />
        <Show when={sideThreadOpen()}>
          <ConversationThread />
        </Show>

        <ConversationPanels onOpenUsage={props.onOpenUsage} />
        {/* A page such as Usage covers the chat, and its recording goes on: the bar stays in sight over the page. */}
        <Show when={props.workspaceCovered && voicePhase() === "recording"}>
          <Portal>
            <CoveredVoiceRecording
              levels={voiceLevels()}
              elapsedSeconds={voiceElapsedSeconds()}
              onCancel={cancelVoiceRecording}
              onFinish={stopVoiceRecording}
            />
          </Portal>
        </Show>
        <ConfirmDialog
          open={managedVoiceNotice.open()}
          tone="default"
          title={t("error.voice.managedNoticeTitle")}
          description={t("error.voice.managedNotice")}
          confirmLabel={t("error.voice.managedContinue")}
          onConfirm={() => managedVoiceNotice.choose("cloud")}
          onCancel={() => managedVoiceNotice.choose(null)}
        >
          <Button variant="outline" onClick={() => managedVoiceNotice.choose("local")}>
            {t("error.voice.managedLocal")}
          </Button>
        </ConfirmDialog>
        <ConfirmDialog
          open={fastModeConfirmationOpen()}
          tone="default"
          title={t("composer.fastMode.confirmTitle")}
          description={t("composer.fastMode.confirmDescription")}
          confirmLabel={t("composer.fastMode.confirm")}
          onConfirm={confirmFastMode}
          onCancel={cancelFastModeConfirmation}
        />
      </main>
    </ConversationViewScopeContext>
  );
}
