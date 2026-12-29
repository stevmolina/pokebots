import type { DirectConversationPage, DirectMessage, DirectMessageRealtimeEvent } from "@pokebots/contracts/ipc";
import { randomUUID } from "expo-crypto";
import { Stack, useIsFocused, useLocalSearchParams } from "expo-router";
import { Button, Input, Typography } from "heroui-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, FlatList, Text, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppLock } from "@/features/app-lock/model/app-lock";
import { CHAT_TEXT_STYLES } from "@/features/chat/components/chat-text-styles";
import {
  type DirectFailure,
  type DirectHostRequest,
  directTypingFor,
  isDirectRequestError,
  markMemberRead,
  matchesDirectPage,
  memberConversationBlock,
  readMemberConversationPage,
  sendMemberReply,
  visibleDirectSequence,
  withDirectMessage,
  withOlderPage,
} from "@/features/direct/model/member-conversation";
import { useMemberDirectory } from "@/features/servers/model/use-server-members";
import { useMobileWorkspace } from "@/features/workspace/context/mobile-workspace-context";
import { subscribeTeamEvents } from "@/features/workspace/model/live-voice-events";
import type { MobileServer } from "@/features/workspace/model/workspace-types";
import { useText } from "@/shared/lib/text";

function one(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

function hostRequest(fetchRaw: DirectHostRequest["fetch"]): DirectHostRequest {
  return { fetch: fetchRaw };
}

/**
 * The conversation a direct-message alert opens. Only the named server can answer it. A host that has no member conversation keeps the limit note and hides the reply field.
 */
export function MemberConversationScreen() {
  const params = useLocalSearchParams<{ memberId?: string | string[]; serverId?: string | string[] }>();
  const memberId = one(params.memberId);
  const [attempt, setAttempt] = useState(0);
  const requestedServerId = one(params.serverId);
  const { t } = useText();
  const { servers, serverDirectoryState, refreshServer, remoteDesktopConnection } = useMobileWorkspace();
  const server = servers.find((candidate) => candidate.id === requestedServerId);
  const directory = useMemberDirectory(server?.id ?? "");
  const person = directory.data?.find((member) => member.membershipId === memberId);
  const title = person?.name || person?.email || t("mobile.chat.direct.title");

  return (
    <View className="flex-1 bg-background">
      <Stack.Screen options={{ title }} />
      {server ? (
        <Conversation
          key={JSON.stringify([server.id, server.membershipId, memberId, attempt])}
          retry={() => {
            if (server.state !== "online") void refreshServer(server.id).catch(() => undefined);
            setAttempt((value) => value + 1);
          }}
          server={server}
          memberId={memberId}
          selfId={server.membershipId}
          members={directory.data ?? null}
          connected={server.state === "online"}
          request={remoteDesktopConnection(server.id)}
        />
      ) : (
        <Status
          text={serverDirectoryState === "loading" ? t("mobile.chat.direct.loading") : t("mobile.chat.direct.offline")}
        />
      )}
    </View>
  );
}

function Conversation({
  retry,
  server,
  memberId,
  selfId,
  members,
  connected,
  request,
}: {
  retry: () => void;
  server: MobileServer;
  memberId: string;
  selfId: string;
  members: readonly { membershipId: string; status: "active" | "revoked" }[] | null;
  connected: boolean;
  request: { fetchRaw: DirectHostRequest["fetch"] } | null;
}) {
  const { t, sourceText } = useText();
  const insets = useSafeAreaInsets();
  const block = useMemo(
    () => memberConversationBlock({ selfId, otherId: memberId, members }),
    [selfId, memberId, members],
  );
  const [page, setPage] = useState<DirectConversationPage | null>(null);
  const [gate, setGate] = useState<"loading" | "offline" | "blocked" | "unsupported" | "failed" | "ready">("loading");
  const [failure, setFailure] = useState<DirectFailure | null>(null);
  const [canReply, setCanReply] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [typing, setTyping] = useState(false);
  const blockOnAccessLoss = useCallback((error: unknown) => {
    if (!isDirectRequestError(error)) return false;
    const { kind } = error.failure;
    if (kind !== "access" && kind !== "unavailable" && kind !== "unsupported") return false;
    setPage(null);
    setCanReply(false);
    setFailure(error.failure);
    setGate("blocked");
    return true;
  }, []);
  const marked = useRef(0);
  const focused = useIsFocused();
  const unlocked = useAppLock((state) => state.status === "ready" && !state.locked && !state.covered);
  const [active, setActive] = useState(AppState.currentState === "active");
  const [visible, setVisible] = useState<Set<string>>(() => new Set());
  const retryMessage = useRef<{ text: string; id: string } | null>(null);
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => setActive(state === "active"));
    return () => listener.remove();
  }, []);
  const onVisible = useCallback(({ viewableItems }: { viewableItems: { item: DirectMessage }[] }) => {
    setVisible(new Set(viewableItems.map(({ item }) => item.id)));
  }, []);
  const list = useRef<FlatList<DirectMessage>>(null);
  const stick = useRef(true);
  const client = useMemo(() => (request ? hostRequest(request.fetchRaw) : null), [request]);
  const pending = useRef<DirectMessageRealtimeEvent[] | null>(null);

  useEffect(() => {
    setVisible(new Set());
    const currentBlock = block;
    if (currentBlock) {
      setFailure(currentBlock);
      setGate("blocked");
      setPage(null);
      setCanReply(false);
      return;
    }
    if (!client || !connected) {
      setGate(server.state === "offline" || server.state === "error" ? "offline" : "loading");
      return;
    }
    let cancelled = false;
    const arrivals: DirectMessageRealtimeEvent[] = [];
    pending.current = arrivals;
    setGate("loading");
    void readMemberConversationPage(client, memberId)
      .then((next) => {
        if (cancelled) return;
        if (!matchesDirectPage(next, selfId, memberId)) {
          setGate("failed");
          return;
        }
        let updated = next;
        for (const event of arrivals) updated = withDirectMessage(updated, event, selfId, memberId) ?? updated;
        pending.current = null;
        stick.current = !updated.readState?.firstUnreadMessageId;
        setPage(updated);
        setCanReply(true);
        setGate("ready");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        pending.current = null;
        if (isDirectRequestError(error) && error.failure.kind === "unsupported") {
          setCanReply(false);
          setGate("unsupported");
          return;
        }
        if (isDirectRequestError(error) && error.failure.kind !== "failed" && error.failure.kind !== "invalid") {
          setFailure(error.failure);
          setGate("blocked");
          return;
        }
        // A thrown request is the connection, not a bad page. A decoded failure is a retry.
        setGate(isDirectRequestError(error) ? "failed" : "offline");
      });
    return () => {
      pending.current = null;
      cancelled = true;
    };
  }, [block, client, connected, memberId, selfId, server.state]);

  useEffect(() => {
    return subscribeTeamEvents((eventServerId, event) => {
      if (eventServerId !== server.id) return;
      const typingNow = directTypingFor(event, selfId, memberId);
      if (typingNow !== null) setTyping(typingNow);
      if (event.type !== "team-direct-message" || !event.memberIds.includes(memberId)) return;
      if (pending.current) {
        pending.current.push(event);
        return;
      }
      setPage((current) => {
        if (!current) return current;
        return withDirectMessage(current, event, selfId, memberId) ?? current;
      });
    });
  }, [memberId, selfId, server.id]);

  useEffect(() => {
    if (!focused || !active || !unlocked || !connected || gate !== "ready" || !client || !page || block) return;
    const visibleThrough = visibleDirectSequence(page, selfId, visible, marked.current);
    if (visibleThrough <= Math.max(marked.current, page.readState?.throughSequence ?? 0)) return;
    const sequence = visibleThrough;
    marked.current = sequence;
    // A failed read leaves the messages on screen. The next new message tries again.
    void markMemberRead(client, { memberId, throughSequence: sequence }).catch((error: unknown) => {
      if (blockOnAccessLoss(error)) return;
      if (marked.current === sequence) marked.current = 0;
    });
  }, [active, block, blockOnAccessLoss, client, connected, focused, gate, memberId, page, unlocked, visible, selfId]);

  const messageCount = page?.messages.length ?? 0;
  useEffect(() => {
    if (messageCount === 0 || !stick.current) return;
    list.current?.scrollToEnd({ animated: false });
  }, [messageCount]);

  const loadEarlier = useCallback(() => {
    const cursor = page?.pageInfo.olderCursor;
    if (!cursor || !client || loadingOlder) return;
    setLoadingOlder(true);
    void readMemberConversationPage(client, memberId, { type: "before", cursor })
      .then((older) => setPage((current) => (current ? withOlderPage(current, older, selfId) : null)))
      .catch((error: unknown) => {
        if (blockOnAccessLoss(error)) return;
        setSendError(t("mobile.chat.direct.failed"));
      })
      .finally(() => setLoadingOlder(false));
  }, [blockOnAccessLoss, client, loadingOlder, memberId, selfId, page?.pageInfo.olderCursor, t]);

  const send = useCallback(() => {
    const text = draft.trim();
    if (!text || !client || sending || !canReply) return;
    setSending(true);
    setSendError(null);
    if (retryMessage.current?.text !== text) retryMessage.current = { text, id: randomUUID() };
    void sendMemberReply(client, { memberId, text, clientMessageId: retryMessage.current.id })
      .then((message) => {
        retryMessage.current = null;
        setDraft("");
        setPage((current) =>
          current
            ? (withDirectMessage(
                current,
                {
                  type: "team-direct-message",
                  message,
                  memberIds: [message.senderMemberId, message.recipientMemberId],
                },
                selfId,
                memberId,
              ) ?? current)
            : current,
        );
      })
      .catch((error: unknown) => {
        if (isDirectRequestError(error) && error.failure.kind === "unsupported") {
          setCanReply(false);
          return;
        }
        if (blockOnAccessLoss(error)) return;
        if (isDirectRequestError(error) && "message" in error.failure) {
          setSendError(sourceText(error.failure.message));
          return;
        }
        setSendError(t("mobile.chat.direct.sendFailed"));
      })
      .finally(() => setSending(false));
  }, [blockOnAccessLoss, canReply, client, draft, memberId, selfId, sending, sourceText, t]);

  if (gate === "loading") return <Status text={t("mobile.chat.direct.loading")} />;
  if (gate === "offline")
    return <Status text={t("mobile.chat.direct.offline")} action={t("mobile.chat.direct.retry")} onAction={retry} />;
  if (gate === "unsupported") return <Status text={t("mobile.chat.direct.limit")} />;
  if (gate === "blocked") {
    const text = failure && "message" in failure ? sourceText(failure.message) : t("mobile.chat.direct.failed");
    return <Status text={text} />;
  }
  if (gate === "failed" || !page) {
    return <Status text={t("mobile.chat.direct.failed")} action={t("mobile.chat.direct.retry")} onAction={retry} />;
  }

  const firstUnread = page.readState?.firstUnreadMessageId ?? null;
  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={-insets.bottom} style={{ flex: 1 }}>
      <FlatList
        ref={list}
        data={page.messages}
        onViewableItemsChanged={onVisible}
        onContentSizeChange={() => {
          if (stick.current) list.current?.scrollToEnd({ animated: false });
        }}
        keyExtractor={(message) => message.id}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
        onScroll={(event) => {
          const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
          stick.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - 48;
        }}
        ListHeaderComponent={
          page.pageInfo.hasOlder ? (
            <View className="px-4 py-2">
              <Button variant="ghost" isDisabled={loadingOlder} onPress={loadEarlier}>
                <Button.Label>
                  {loadingOlder ? t("mobile.chat.direct.loading") : t("mobile.chat.direct.earlier")}
                </Button.Label>
              </Button>
            </View>
          ) : undefined
        }
        ListEmptyComponent={<Status text={t("mobile.chat.direct.empty")} />}
        renderItem={({ item }) => (
          <MessageRow message={item} own={item.senderMemberId === selfId} unread={item.id === firstUnread} />
        )}
      />
      {typing ? (
        <Typography.Paragraph type="body-xs" className="px-4 pb-1 text-muted">
          {t("mobile.chat.direct.typing")}
        </Typography.Paragraph>
      ) : null}
      {sendError ? (
        <Typography.Paragraph accessibilityRole="alert" type="body-xs" className="px-4 pb-1 text-danger-text">
          {sendError}
        </Typography.Paragraph>
      ) : null}
      {canReply ? (
        <View className="flex-row items-end gap-2 px-3 pt-2" style={{ paddingBottom: Math.max(insets.bottom, 12) }}>
          <View className="flex-1">
            <Input
              value={draft}
              onChangeText={setDraft}
              placeholder={t("mobile.chat.direct.placeholder")}
              accessibilityLabel={t("mobile.chat.direct.placeholder")}
              editable={!sending}
            />
          </View>
          <Button isDisabled={sending || draft.trim().length === 0} onPress={send}>
            <Button.Label>{sending ? t("mobile.chat.direct.sending") : t("mobile.chat.direct.send")}</Button.Label>
          </Button>
        </View>
      ) : (
        <View className="px-6 py-4" style={{ paddingBottom: Math.max(insets.bottom, 12) }}>
          <Typography.Paragraph className="text-muted">{t("mobile.chat.direct.limit")}</Typography.Paragraph>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

function MessageRow({ message, own, unread }: { message: DirectMessage; own: boolean; unread: boolean }) {
  const { t } = useText();
  return (
    <View className="px-4">
      {unread ? (
        <View
          accessible
          accessibilityLabel={t("mobile.chat.unread.lineLabel")}
          className="flex-row items-center gap-2 py-2"
        >
          <View className="h-px flex-1 bg-accent" />
          <Typography.Paragraph type="body-xs" className="font-semibold text-accent">
            {t("mobile.chat.unread.line")}
          </Typography.Paragraph>
          <View className="h-px flex-1 bg-accent" />
        </View>
      ) : null}
      <View className={`mb-2 max-w-[85%] ${own ? "self-end" : "self-start"}`}>
        <View className={`rounded-2xl px-3 py-2 ${own ? "bg-accent" : "bg-control"}`}>
          <Text className={own ? "text-accent-foreground" : "text-foreground"} style={CHAT_TEXT_STYLES.body}>
            {message.text}
          </Text>
        </View>
      </View>
    </View>
  );
}

function Status({ text, action, onAction }: { text: string; action?: string; onAction?: () => void }) {
  return (
    <View className="flex-1 items-center justify-center gap-3 px-6">
      <Typography.Paragraph className="text-center text-muted">{text}</Typography.Paragraph>
      {action && onAction ? (
        <Button variant="ghost" onPress={onAction}>
          <Button.Label>{action}</Button.Label>
        </Button>
      ) : null}
    </View>
  );
}
