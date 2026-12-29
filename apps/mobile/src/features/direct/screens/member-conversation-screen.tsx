import type { DirectConversationPage, DirectMessage } from "@pokebots/contracts/ipc";
import { randomUUID } from "expo-crypto";
import { Stack, useLocalSearchParams } from "expo-router";
import { Button, Input, Typography } from "heroui-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Text, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CHAT_TEXT_STYLES } from "@/features/chat/components/chat-text-styles";
import {
  type DirectFailure,
  type DirectHostRequest,
  directTypingFor,
  isDirectRequestError,
  markMemberRead,
  memberConversationBlock,
  readMemberConversationPage,
  sendMemberReply,
  withDirectMessage,
  withOlderPage,
} from "@/features/direct/model/member-conversation";
import { useServerMembers } from "@/features/servers/model/use-server-members";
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
 * The conversation a direct-message alert opens. The server is the one the alert selected, or the
 * open server. A host that has no member conversation keeps the limit note and hides the reply field.
 */
export function MemberConversationScreen() {
  const params = useLocalSearchParams<{ memberId?: string | string[]; serverId?: string | string[] }>();
  const memberId = one(params.memberId);
  const requestedServerId = one(params.serverId);
  const { t } = useText();
  const { servers, activeServer, remoteDesktopConnection } = useMobileWorkspace();
  const server =
    servers.find((candidate) => candidate.id === requestedServerId) ??
    servers.find((candidate) => candidate.id === activeServer.id);
  const directory = useServerMembers(server?.id ?? "");
  const person = directory.members.data?.find((member) => member.membershipId === memberId);
  const title = person?.name || person?.email || t("mobile.chat.direct.title");

  return (
    <View className="flex-1 bg-background">
      <Stack.Screen options={{ title }} />
      {server ? (
        <Conversation
          server={server}
          memberId={memberId}
          selfId={server.membershipId}
          members={directory.members.data ?? null}
          membersPending={directory.members.isPending && !directory.members.isError}
          connected={server.state === "online"}
          request={remoteDesktopConnection(server.id)}
        />
      ) : (
        <Status text={t("mobile.chat.direct.offline")} />
      )}
    </View>
  );
}

function Conversation({
  server,
  memberId,
  selfId,
  members,
  membersPending,
  connected,
  request,
}: {
  server: MobileServer;
  memberId: string;
  selfId: string;
  members: readonly { membershipId: string; status: "active" | "revoked" }[] | null;
  membersPending: boolean;
  connected: boolean;
  request: { fetchRaw: DirectHostRequest["fetch"] } | null;
}) {
  const { t, sourceText } = useText();
  const insets = useSafeAreaInsets();
  const knownMembers = membersPending ? null : members;
  const block = memberConversationBlock({ selfId, otherId: memberId, members: knownMembers });
  const [page, setPage] = useState<DirectConversationPage | null>(null);
  const [gate, setGate] = useState<"loading" | "offline" | "blocked" | "unsupported" | "failed" | "ready">("loading");
  const [failure, setFailure] = useState<DirectFailure | null>(null);
  const [canReply, setCanReply] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [typing, setTyping] = useState(false);
  const marked = useRef(0);
  const shown = `${server.id}:${memberId}`;
  const [shownKey, setShownKey] = useState(shown);
  if (shownKey !== shown) {
    setShownKey(shown);
    setPage(null);
    setGate("loading");
    setCanReply(false);
    setFailure(null);
    setSendError(null);
    setTyping(false);
    marked.current = 0;
  }
  const list = useRef<FlatList<DirectMessage>>(null);
  const stick = useRef(true);
  const client = useMemo(() => (request ? hostRequest(request.fetchRaw) : null), [request]);
  // The block object is new each render. The kind and the host sentence stay the same.
  const blockKey = block ? `${block.kind}:${block.message}` : "";
  const blockRef = useRef(block);
  blockRef.current = block;
  const loadToken = `${attempt}:${blockKey}:${memberId}:${connected}:${membersPending}:${server.state}:${client ? "up" : "down"}`;

  useEffect(() => {
    if (loadToken.length === 0) return;
    const currentBlock = blockRef.current;
    if (currentBlock && (currentBlock.kind === "self" || !membersPending)) {
      setFailure(currentBlock);
      setGate("blocked");
      setPage(null);
      setCanReply(false);
      return;
    }
    if (membersPending) {
      setGate("loading");
      return;
    }
    if (!client || !connected) {
      setGate(server.state === "offline" || server.state === "error" ? "offline" : "loading");
      return;
    }
    let cancelled = false;
    setGate("loading");
    void readMemberConversationPage(client, memberId)
      .then((next) => {
        if (cancelled) return;
        setPage(next);
        setCanReply(true);
        setGate("ready");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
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
      cancelled = true;
    };
  }, [client, connected, loadToken, memberId, membersPending, server.state]);

  useEffect(() => {
    return subscribeTeamEvents((eventServerId, event) => {
      if (eventServerId !== server.id) return;
      const typingNow = directTypingFor(event, selfId, memberId);
      if (typingNow !== null) setTyping(typingNow);
      setPage((current) => {
        if (!current) return current;
        return withDirectMessage(current, event, selfId, memberId) ?? current;
      });
    });
  }, [memberId, selfId, server.id]);

  useEffect(() => {
    const last = page?.messages.at(-1);
    if (!last || !client || last.sequence <= marked.current) return;
    const sequence = last.sequence;
    marked.current = sequence;
    // A failed read leaves the messages on screen. The next new message tries again.
    void markMemberRead(client, { memberId, throughSequence: sequence }).catch(() => {
      if (marked.current === sequence) marked.current = 0;
    });
  }, [client, memberId, page]);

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
      .then((older) => setPage((current) => (current ? withOlderPage(current, older) : older)))
      .catch(() => {
        setSendError(t("mobile.chat.direct.failed"));
      })
      .finally(() => setLoadingOlder(false));
  }, [client, loadingOlder, memberId, page?.pageInfo.olderCursor, t]);

  const send = useCallback(() => {
    const text = draft.trim();
    if (!text || !client || sending || !canReply) return;
    setSending(true);
    setSendError(null);
    void sendMemberReply(client, { memberId, text, clientMessageId: randomUUID() })
      .then((message) => {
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
        if (isDirectRequestError(error) && "message" in error.failure) {
          setSendError(sourceText(error.failure.message));
          return;
        }
        setSendError(t("mobile.chat.direct.sendFailed"));
      })
      .finally(() => setSending(false));
  }, [canReply, client, draft, memberId, selfId, sending, sourceText, t]);

  if (gate === "loading") return <Status text={t("mobile.chat.direct.loading")} />;
  if (gate === "offline") return <Status text={t("mobile.chat.direct.offline")} />;
  if (gate === "unsupported") return <Status text={t("mobile.chat.direct.limit")} />;
  if (gate === "blocked") {
    const text = failure && "message" in failure ? sourceText(failure.message) : t("mobile.chat.direct.failed");
    return <Status text={text} />;
  }
  if (gate === "failed" || !page) {
    return (
      <Status
        text={t("mobile.chat.direct.failed")}
        action={t("mobile.chat.direct.retry")}
        onAction={() => setAttempt((value) => value + 1)}
      />
    );
  }

  const firstUnread = page.readState?.firstUnreadMessageId ?? null;
  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={-insets.bottom} style={{ flex: 1 }}>
      <FlatList
        ref={list}
        data={page.messages}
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
          ) : null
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
