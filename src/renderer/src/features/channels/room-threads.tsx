import { type ChannelMessage, type ChannelPage, canPreviewAttachment } from "@pokebots/contracts/ipc";
import { type RoomThreadLine, roomConversation, roomThreadLines } from "@pokebots/contracts/room-threads";
import { isSharedSpeech } from "@pokebots/contracts/shared-rooms-stored";
import type { AgentMessage, AgentProfile } from "@pokebots/ui/data";
import type { ChannelWorker } from "@pokebots/ui/features/channels/ChannelActivityIndicator";
import type { ChatMessageAuthor } from "@pokebots/ui/features/conversation/ChatMessageRow";
import { dayMarkerLabel } from "@pokebots/ui/features/conversation/chat-day-markers";
import type { ComposerGuest } from "@pokebots/ui/features/conversation/composer-picker";
import { ownMessageAuthor } from "@pokebots/ui/features/conversation/own-bubble";
import { AgentThreadView } from "@pokebots/ui/features/conversation/threads/AgentThreadView";
import { RoomThreadRow } from "@pokebots/ui/features/shared-rooms/RoomThreadRow";
import { useText } from "@pokebots/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, onSettled } from "solid-js";
import { useCompactMessageActions } from "../../compact-message-actions-preference";
import { deviceQuoteShortcut, deviceSendShortcut } from "../../send-shortcut-preference";
import { useThreadVisualReplyCard } from "../conversation/ChatVisualReply";
import { useConversationViewScope } from "../conversation/conversation-scope";
import type { ConversationChannelThreads, ThreadSendResult } from "../conversation/conversation-types";
import { threadProgressRows } from "../conversation/narration-rows";
import { createThreadPendingView } from "../conversation/stores/thread-pending-sends";
import { createChannelRows } from "./channel-rows";

/** A thread whose first message is not loaded reads this many older pages for it, then shows without it. */
const ROOT_PAGES = 20;

import { roomAuthorPicture } from "@pokebots/contracts/shared-rooms";
export interface RoomThreadsEnvironment {
  /** The host keeps threads, and the channel is a shared room that the reader can write in. */
  available: () => boolean;
  /** The room with its threads, in one list. */
  page: () => ChannelPage | null;
  loadOlder: () => Promise<void>;
  ownRow: (row: AgentMessage) => boolean;
  ownAuthor: (author: ChannelMessage["author"]) => boolean;
  /** An agent or a bot of another person, by the id of an author in the room. */
  agentAuthor: (id: string) => ChatMessageAuthor;
  workers: (page: ChannelPage) => ChannelWorker[];
  activeRuns: (page: ChannelPage) => string[];
  stop: (page: ChannelPage) => void;
  mentionAgents: () => AgentProfile[];
  guests: () => readonly ComposerGuest[] | undefined;
  send: (input: {
    rootId: string;
    text: string;
    attachmentDraftIds: string[];
    replyToMessageId: string | null;
    clientMessageId?: string | undefined;
  }) => Promise<ThreadSendResult>;
}

/** A person of the room, on the left with their initials, as in the main chat. */
const personAuthor = (name: string, page: ChannelPage | null): ChatMessageAuthor => ({
  avatarUrl: roomAuthorPicture(page?.channel.room?.people ?? [], name),
  kind: "member",
  name,
  avatarSeed: name,
  side: "start",
});

/** The threads of a shared room, for the conversation view of its channel. */
export function createRoomThreads(env: RoomThreadsEnvironment): ConversationChannelThreads {
  const { t, format } = useText();
  const lines = createMemo(() => roomThreadLines(env.page()?.messages ?? []));
  const entryOf = (messageId: string) => env.page()?.messages.find((entry) => entry.id === messageId);
  const threadPage = (rootId: string) => {
    const page = env.page();
    return page ? roomConversation(page, rootId) : null;
  };
  const face = (author: ChannelMessage["author"]): ChatMessageAuthor =>
    author.kind === "member"
      ? personAuthor(author.shared?.name ?? author.name, env.page())
      : env.agentAuthor(author.id);
  const label = (line: RoomThreadLine) =>
    t(line.earlier ? "sharedRooms.thread.earlier" : "sharedRooms.thread.replies", { count: line.count });

  return {
    tab: (rootId) => {
      const page = threadPage(rootId);
      if (!env.available() || !page || page.messages.length === 0) return undefined;
      return {
        id: rootId,
        kind: "side",
        title: t("sharedRooms.thread.title"),
        updatedAt: page.messages.at(-1)?.message.createdAt ?? "",
        status: { kind: env.workers(page).length > 0 ? "working" : "idle" },
      };
    },
    canReply: (message) => {
      if (!env.available()) return false;
      const entry = entryOf(message.id);
      return entry !== undefined && entry.threadRootId === undefined && isSharedSpeech(entry);
    },
    Rows: (props) => {
      const own = () => {
        const entry = entryOf(props.messageId);
        return entry?.author.kind === "member" && env.ownAuthor(entry.author);
      };
      return (
        <For each={lines().get(props.messageId) ?? []} keyed={(line) => line.rootId}>
          {(line) => (
            <RoomThreadRow
              faces={line().authors.map(face)}
              label={label(line())}
              time={dayMarkerLabel(undefined, line().lastAt, { t, format }) ?? ""}
              lastAt={line().lastAt}
              own={own()}
              open={props.openId === line().rootId}
              onOpen={() => props.onOpen(line().rootId)}
            />
          )}
        </For>
      );
    },
    Pane: (props) => <RoomThreadPane env={env} rootId={props.rootId} page={threadPage} resizer={props.resizer} />,
  };
}

/** One thread of a room in the side panel: its first message, the replies, and a message box of its own. */
function RoomThreadPane(props: {
  env: RoomThreadsEnvironment;
  rootId: string;
  page: (rootId: string) => ChannelPage | null;
  resizer: JSX.Element;
}) {
  const {
    props: view,
    openExternalMessageUrl,
    previewAttachment,
    attachmentAction,
    attachmentDownloads,
    openThreadFile,
    installedSkills,
    pendingSends,
    threadComposer,
    copyMessage,
    copiedMessageId,
    openQuote,
  } = useConversationViewScope();
  const { t } = useText();
  const compactMessageActions = useCompactMessageActions();
  const page = createMemo(() => props.page(props.rootId));
  const allRows = createChannelRows(page, props.env.ownRow);
  // A question that waits shows its card in the main chat, as in the side thread of an agent.
  const storedRows = createMemo(() => allRows().filter((row) => row.questionPrompt?.resolution !== null));
  const replies = () =>
    page()?.messages.filter((entry) => entry.id !== props.rootId && isSharedSpeech(entry)).length ?? 0;
  const workers = createMemo(() => {
    const current = page();
    return current ? props.env.workers(current) : [];
  });
  const writers = createMemo(() => new Set(workers().map((worker) => worker.id)));
  /* On a "natural" server, the progress updates of each member show, as in the main chat of the room. */
  const messages = createMemo(() =>
    view.responseStyle === "natural"
      ? threadProgressRows(storedRows(), {
          provider: (thinking) => props.env.agentAuthor(thinking.senderAgentId ?? "").agent?.provider,
          writtenNow: (message) => message.senderAgentId !== undefined && writers().has(message.senderAgentId),
          channel: true,
        })
      : storedRows(),
  );
  const working = () => {
    const current = page();
    return current !== null && props.env.activeRuns(current).length > 0;
  };

  let olderPages = 0;
  createEffect(
    () => ({
      cursor: props.env.page()?.olderCursor,
      missing: page()?.messages.every((entry) => entry.id !== props.rootId) === true,
    }),
    ({ cursor, missing }) => {
      if (!cursor || !missing || olderPages >= ROOT_PAGES) return;
      olderPages += 1;
      void props.env.loadOlder();
    },
  );

  const draftKey = () => threadComposer.sideDraftKey(props.rootId);
  const draft = () => {
    const key = draftKey();
    return key ? threadComposer.draft(key) : undefined;
  };
  const rowImages = () => {
    const key = draftKey();
    return key ? threadComposer.rowImages(key) : [];
  };
  const pendingView = createThreadPendingView({
    pendingSends,
    draftKey,
    hostMessages: messages,
    queuedDeliveries: () => [],
    serverName: () => view.server?.name,
    canEdit: () => !draft()?.text.trim() && !draft()?.attachments.length,
    onRetry: (key, clientMessageId) => threadComposer.retryPendingSend(key, clientMessageId),
    onEdit: (key, clientMessageId) => threadComposer.editPendingSend(key, clientMessageId),
    onDismiss: (key, clientMessageId) => threadComposer.dismissPendingSend(key, clientMessageId),
  });
  const visualReplyCard = useThreadVisualReplyCard(draftKey);

  const deliver = (
    text: string,
    attachmentDraftIds: string[],
    replyToMessageId: string | null = null,
    clientMessageId?: string,
  ) => props.env.send({ rootId: props.rootId, text, attachmentDraftIds, replyToMessageId, clientMessageId });
  const sent = async (result: Promise<ThreadSendResult>) => "messageId" in (await result);
  const send = (text: string) =>
    threadComposer.send(
      {
        onSend: (body, attachmentIds, replyTo) => sent(deliver(body, attachmentIds, replyTo)),
        onDeliver: (body, attachmentIds, replyTo, _artifact, _queueOnly, _steer, clientMessageId) =>
          deliver(body, attachmentIds, replyTo, clientMessageId),
      },
      text,
      draftKey(),
    );

  const author = (message: AgentMessage): ChatMessageAuthor => {
    if (message.author === "agent") return props.env.agentAuthor(message.senderAgentId ?? "");
    if (message.senderMember && !props.env.ownRow(message))
      return personAuthor(message.senderMember.name, props.env.page());
    return ownMessageAuthor({
      name: t("chat.message.you"),
      style: "classic",
      agent: undefined,
      chatColor: view.currentUserChatColor ?? undefined,
    });
  };
  const replyTo = () => {
    const id = draft()?.replyToMessageId;
    return id ? messages().find((message) => message.id === id) : undefined;
  };
  // The reader opened the thread to write in it.
  const [focusRequest, setFocusRequest] = createSignal(0);
  onSettled(() => {
    setFocusRequest(1);
  });

  return (
    <aside
      id="side-thread-panel"
      class="browser-panel side-thread-panel"
      aria-label={t("conversation.threads.view.label", { title: t("sharedRooms.thread.title") })}
    >
      {props.resizer}
      <AgentThreadView
        task={null}
        viewId={props.rootId}
        limit={1}
        hideTitle
        agents={view.agents}
        channel={{
          title: t("sharedRooms.thread.title"),
          placeholder: t("sharedRooms.thread.reply"),
          rootId: props.rootId,
          repliesLabel: replies() > 0 ? t("sharedRooms.thread.replies", { count: replies() }) : undefined,
          author,
          workers: workers(),
          working: working(),
          mentionAgents: props.env.mentionAgents(),
          guests: props.env.guests(),
          everyoneMention: props.env.mentionAgents().length + (props.env.guests()?.length ?? 0) > 1,
        }}
        messages={pendingView.messages()}
        skills={installedSkills()}
        draft={draft()?.text ?? ""}
        draftAttachments={draft()?.attachments}
        rowAttachments={rowImages()}
        pendingImages={threadComposer.pendingImages(draftKey())}
        onRemoveAttachment={(attachment) => threadComposer.removeAttachment(draftKey(), attachment.id)}
        onPasteFiles={
          view.channel?.attachmentsHidden?.()
            ? undefined
            : (files, selection, text) => threadComposer.pasteFiles(files, selection, draftKey(), text)
        }
        onDraftChange={(text) => threadComposer.setText(draftKey(), text)}
        onOpenDraftAttachment={(attachment) =>
          canPreviewAttachment(attachment) ? void previewAttachment(attachment) : attachmentAction(attachment, "open")
        }
        mediaSource={view.runtime?.attachmentMedia}
        downloads={attachmentDownloads}
        focusRequest={focusRequest()}
        sendShortcut={deviceSendShortcut(view.platform)}
        onSend={send}
        onStop={() => {
          const current = page();
          if (current) props.env.stop(current);
        }}
        onOpenLink={(url) => void openExternalMessageUrl(url)}
        onOpenFile={openThreadFile}
        onOpenQuote={openQuote}
        onPreview={(attachment) => void previewAttachment(attachment)}
        onAttachmentAction={attachmentAction}
        onRespondApproval={() => Promise.resolve(false)}
        messageCard={visualReplyCard}
        onCopyMessage={(message) => void copyMessage(message)}
        copiedMessageId={copiedMessageId()}
        compactMessageActions={compactMessageActions()}
        onDeleteMessage={view.onDeleteMessage}
        canDeleteMessage={view.canDeleteMessage}
        onReply={(message) => threadComposer.setReply(draftKey(), message.id)}
        replyTo={replyTo()}
        onCancelReply={() => threadComposer.setReply(draftKey(), null)}
        selectionActions={{
          onSend: (messageId, body) => sent(deliver(body, [], messageId)),
          quoteShortcut: deviceQuoteShortcut(view.platform),
        }}
        pendingSends={pendingView.pendingSends}
        macWindowControls={view.platform === "darwin"}
      />
    </aside>
  );
}
