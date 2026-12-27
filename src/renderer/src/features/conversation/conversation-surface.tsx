import type { ComposerSendVoice } from "@pokebots/ui/features/conversation/ComposerSendControl";
import type {
  ComposerEditorAdapter,
  ComposerMenuAdapter,
  ComposerUploadsAdapter,
} from "@pokebots/ui/features/conversation/composer-adapter";
import { createMemo } from "solid-js";
import {
  ConversationSpeakingBar,
  ImageInputCard,
  OpenWaitsCard,
  openWaitItems,
  ProviderWaitCard,
} from "./ConversationComposerStack";
import { ConversationRunOn } from "./ConversationRunOn";
import { composerClipboardAdapter, composerUploadFiles } from "./composer-adapters";
import { useConversationViewScope } from "./conversation-scope";
import { createProviderWait } from "./stores/provider-wait";

/**
 * The parts of a message box that every chat has: the agent's own chat and each of its side threads.
 * `ConversationComposer` and `ConversationThread` both read them here, so a feature added once reaches
 * every chat. `place` says which message box asks; each part gives the version for it.
 *
 * A part that only one chat has stays in its component: New chat and the queue panel are the agent's
 * own chat; branch and pins of a message are a thread's.
 */
export function useConversationSurface(place: "chat" | "thread") {
  const scope = useConversationViewScope();
  const {
    props,
    conversationTarget,
    threadComposer,
    threadUploads,
    currentUploads,
    removeUpload,
    retryUpload,
    attachmentBusy,
    pasteFiles,
    releaseCutAttachments,
    choosePhotos,
    canTeachBrowserTask,
    openBrowserTeach,
    voiceConversationAvailable,
    voiceConversationOpen,
    toggleVoiceConversation,
    voicePhase,
    agentProviderName,
    providerSilentMinutes,
    providerOffline,
    currentDraft,
  } = scope;
  const thread = () => {
    const target = conversationTarget();
    return target?.kind === "agent" && target.taskId !== undefined ? target : undefined;
  };
  /**
   * The message box of the open side thread, or of the agent's own chat. The chat's box stays mounted
   * under an open thread, so the place is the caller's, not the view's.
   */
  const inThread = () => place === "thread";
  const threadDraft = () => {
    const key = threadComposer.openDraftKey();
    return key ? threadComposer.draft(key) : undefined;
  };

  /** Copy, cut and paste of files, into the draft of the chat or of the open thread. */
  const chatClipboard = composerClipboardAdapter({
    get preview() {
      return props.runtime?.previewAttachment;
    },
    releaseCut: releaseCutAttachments,
    paste: (copy, selection) => pasteFiles(copy.files, selection, copy),
  });
  const threadClipboard = composerClipboardAdapter({
    get preview() {
      return props.runtime?.previewAttachment;
    },
    releaseCut: (attachments, remaining, copied) =>
      threadComposer.releaseCut(threadComposer.openDraftKey(), attachments, remaining, copied),
    paste: (copy, selection) => threadComposer.pasteCopy(copy, selection),
  });
  /** The editor behaviors. `steer` is Tab into the running turn, which each chat decides. */
  const editor = (steer: (() => void) | undefined): ComposerEditorAdapter => {
    const files = inThread() ? props.threads?.acceptsFiles === true : true;
    return {
      onSteer: steer,
      onSearchThreads: props.onSearchThreads,
      ...(files ? (inThread() ? threadClipboard : chatClipboard) : {}),
    };
  };

  /** The voice conversation with the chat or thread, from the "+" menu. While one runs, the pill and Send end it. */
  const openVoice = () =>
    voiceConversationAvailable() && !voiceConversationOpen() ? toggleVoiceConversation : undefined;
  /**
   * The "+" menu items. A channel has no Teach or Voice, as a message there goes to many agents.
   * The Photos grid needs this Mac's OS picker, so only the desktop app on macOS 13+ has it. A new
   * thread has no thread to teach yet.
   */
  const menu = (): ComposerMenuAdapter => {
    const photos = props.photoPicker === true && !props.runtime;
    if (props.channel) return { onChoosePhotos: photos ? () => void choosePhotos() : undefined };
    if (!inThread())
      return {
        onChoosePhotos: photos ? () => void choosePhotos() : undefined,
        // Quick Chat has the agent's own chat, so a channel or a side thread does not offer it.
        onPointAndChat: props.onPointAndChat,
        onTeach: canTeachBrowserTask() ? () => void openBrowserTeach() : undefined,
        onVoice: openVoice(),
      };
    return {
      onChoosePhotos: photos && props.threads?.acceptsFiles ? () => void threadComposer.choosePhotos() : undefined,
      onTeach: thread() && canTeachBrowserTask() ? () => void openBrowserTeach() : undefined,
      onVoice: openVoice(),
      onNewThread: thread() ? scope.startNewThread : undefined,
    };
  };

  /**
   * What Send does with nothing to send: start or end the voice conversation, as on mobile. `blocked`
   * is a reason of the chat to keep Send, such as a send that runs.
   */
  const sendVoice = (blocked: boolean): ComposerSendVoice | undefined => {
    if (blocked || !voiceConversationAvailable() || voicePhase() !== "idle") return undefined;
    return voiceConversationOpen() ? "end" : "start";
  };

  /** The chips of the files that still upload, with Retry in the chat and Cancel where the runtime can stop an import. */
  const uploads = (): ComposerUploadsAdapter | undefined => {
    const cancel = props.runtime?.cancelImportFiles;
    if (!inThread()) {
      const files = composerUploadFiles(currentUploads());
      return {
        files,
        onRemove: removeUpload,
        onRetry: retryUpload,
        ...(cancel && attachmentBusy() ? { onCancel: () => void cancel() } : {}),
      };
    }
    const files = composerUploadFiles(threadUploads());
    const importing = threadComposer.importing(threadComposer.openDraftKey());
    if (files.length === 0 && !importing) return undefined;
    return { files, onRemove: removeUpload, ...(cancel && importing ? { onCancel: () => void cancel() } : {}) };
  };

  /** The reply that is read aloud, with Stop. */
  const speakingBar = () => (
    <ConversationSpeakingBar
      agent={props.agent}
      serverId={props.server?.id ?? "local"}
      hidden={voiceConversationOpen()}
    />
  );

  /** The open waits. A thread lists the waits that serve one of its requests; the chat lists all of them. */
  const waitItems = createMemo(() => {
    const waits = props.waits ?? [];
    if (!inThread()) return openWaitItems(waits, props.queue);
    const ids = new Set((props.threads?.conversation?.messages ?? []).map((message) => message.id));
    return openWaitItems(
      waits.filter((wait) => ids.has(wait.requestMessageId)),
      props.queue,
    );
  });
  const waitsCard = () => (
    <OpenWaitsCard
      items={waitItems()}
      onCancel={props.onCancelWait}
      onShowRequest={
        props.onOpenSearchMessage
          ? (waitId) => {
              const wait = props.waits?.find((entry) => entry.id === waitId);
              if (wait) void props.onOpenSearchMessage?.(wait.requestMessageId);
            }
          : undefined
      }
    />
  );

  /** The silence of the open thread's running turn. The chat's own comes from its activity store. */
  const threadProviderWait = createProviderWait({
    waiting: () =>
      Boolean(props.agent && props.threads?.open?.activeTurnId) &&
      !props.threads?.approval &&
      !props.prompt &&
      !props.browserTakeover,
    update: () => {
      const turnId = props.threads?.open?.activeTurnId;
      if (!turnId) return null;
      const last = props.threads?.conversation?.messages.at(-1);
      return [turnId, props.threads?.open?.progress, last?.id, last?.text.length, last?.status].join("\u0000");
    },
  });
  const providerWaitCard = () => (
    <ProviderWaitCard
      provider={agentProviderName()}
      silentMinutes={inThread() ? threadProviderWait.silentMinutes() : providerSilentMinutes()}
      offline={inThread() ? threadProviderWait.offline() : providerOffline()}
    />
  );

  /** The notice of a text-only custom model while the draft of this chat or thread has an image. */
  const imageInputCard = () => (
    <ImageInputCard
      agent={props.channel ? undefined : props.agent}
      attachments={(inThread() ? threadDraft()?.attachments : currentDraft().attachments) ?? []}
      customProviders={props.customProviders}
      onUpdateCustomProvider={props.onUpdateCustomProvider}
    />
  );

  /**
   * The Run on row. The chat's message box stays mounted under an open thread, so each box shows it only
   * while its own session is in view.
   */
  const below = () => (
    <ConversationRunOn
      agentId={props.agent?.id}
      placement={(props.threads?.open !== undefined) === inThread() ? props.threads?.placement : undefined}
    />
  );

  return {
    target: conversationTarget,
    editor,
    below,
    menu,
    sendVoice,
    onToggleVoice: toggleVoiceConversation,
    uploads,
    speakingBar,
    waitsCard,
    providerWaitCard,
    imageInputCard,
  };
}
