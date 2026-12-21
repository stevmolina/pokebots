import { IndependentClient, IndependentSession } from "@pokebots/team-client/independent";
import { randomUUID } from "expo-crypto";
import { useIsFocused } from "expo-router";
import { Button, Input, Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Alert, ScrollView, type ScrollViewInstance, View } from "react-native";
import { KeyboardAvoidingView, useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChatComposer } from "@/features/chat/components/chat-composer";
import {
  SettingsContent,
  SettingsNote,
  SettingsRow,
  SettingsSection,
} from "@/features/settings/components/settings-content";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { composerBottomGap } from "@/shared/lib/composer-metrics";
import { useText } from "@/shared/lib/text";

interface Source {
  origin: string;
  agentId?: string;
  taskId?: string;
}

export function IndependentThreadsScreen(source: Source) {
  const { t } = useText();
  const [origin, setOrigin] = useState(source.origin);
  const [login, setLogin] = useState("");
  const [session, setSession] = useState<IndependentSession>();
  const [failed, setFailed] = useState(false);
  const [connecting, setConnecting] = useState(false);
  async function connect() {
    if (connecting) return;
    setConnecting(true);
    const next = new IndependentSession(new IndependentClient(origin.trim(), login.trim()));
    setLogin("");
    const initial = origin.trim() === source.origin ? source : undefined;
    await next.open(initial?.agentId, initial?.taskId === "main" ? null : initial?.taskId);
    setConnecting(false);
    setFailed(!next.read().directory);
    if (next.read().directory) setSession(next);
  }
  if (session)
    return (
      <OwnerChat
        session={session}
        source={origin.trim() === source.origin ? source : { origin: origin.trim() }}
        disconnect={() => setSession(undefined)}
      />
    );
  return (
    <SettingsContent headerOverlaysContent={false}>
      <SheetFormField
        label={t("mobile.agent.independent.origin")}
        value={origin}
        inputMode="url"
        autoCapitalize="none"
        autoCorrect={false}
        editable={!connecting}
        onChangeText={(value) => {
          setOrigin(value);
          setLogin("");
        }}
      />
      <Input
        accessibilityLabel={t("mobile.agent.independent.login")}
        placeholder={t("mobile.agent.independent.login")}
        secureTextEntry
        autoCorrect={false}
        autoCapitalize="none"
        autoComplete="off"
        editable={!connecting}
        value={login}
        onChangeText={setLogin}
      />
      {failed ? <SettingsNote>{t("mobile.agent.independent.signInFailed")}</SettingsNote> : null}
      <Button isDisabled={connecting || !login.trim()} onPress={() => void connect()}>
        <Button.Label>{t("mobile.agent.independent.signIn")}</Button.Label>
      </Button>
    </SettingsContent>
  );
}

function OwnerChat({
  session,
  source,
  disconnect,
}: {
  session: IndependentSession;
  source: Source;
  disconnect: () => void;
}) {
  const { t } = useText();
  const focused = useIsFocused();
  const view = useSyncExternalStore(session.subscribe, session.read);
  const [title, setTitle] = useState("");
  const [draft, setDraft] = useState("");
  const [failures, setFailures] = useState(0);
  const { progress: keyboardProgress } = useReanimatedKeyboardAnimation();
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollViewInstance>(null);
  const [foreground, muted, background, raised, action, actionForeground] = useThemeColor([
    "foreground",
    "muted",
    "default",
    "surface-tertiary",
    "accent",
    "accent-foreground",
  ]);
  useEffect(() => {
    if (!focused) return;
    const timer = setInterval(() => void session.poll(), 3000);
    return () => clearInterval(timer);
  }, [focused, session]);
  const { thread, directory } = view;
  if (!directory) return null;
  const note =
    view.error === "migrate"
      ? t("mobile.agent.independent.migrateFailed")
      : view.error || view.offline
        ? t("mobile.agent.independent.loadFailed")
        : null;
  const agentId = source.agentId;
  const taskId = source.taskId;
  function confirmMove(target: string) {
    Alert.alert(
      t("mobile.agent.independent.transferTitle"),
      t("mobile.agent.independent.transferBody", { peer: target }),
      [
        { text: t("mobile.agent.independent.migrateCancel"), style: "cancel" },
        { text: t("mobile.agent.independent.transferConfirm"), onPress: () => void session.transfer(target) },
      ],
    );
  }
  if (thread)
    return (
      <KeyboardAvoidingView
        automaticOffset
        behavior="padding"
        className="bg-background"
        enabled={focused}
        keyboardVerticalOffset={composerBottomGap(0) - composerBottomGap(insets.bottom)}
        style={{ flex: 1 }}
      >
        <View className="flex-row items-center justify-between px-3">
          <Button
            variant="ghost"
            onPress={() => {
              setDraft("");
              void session.select();
            }}
          >
            <Button.Label>{t("mobile.agent.independent.title")}</Button.Label>
          </Button>
          <Typography.Paragraph numberOfLines={1}>{directory.machineId}</Typography.Paragraph>
        </View>
        <Typography.Paragraph className="px-4 text-text-secondary" numberOfLines={1}>
          {thread.title}
        </Typography.Paragraph>
        {note ? <SettingsNote>{note}</SettingsNote> : null}
        <ScrollView
          ref={scroll}
          className="flex-1"
          keyboardDismissMode="interactive"
          onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
        >
          {view.entries.map((row) => (
            <View
              key={row.role + row.requestId}
              className={
                row.role === "user"
                  ? "mx-4 my-2 max-w-[85%] self-end rounded-2xl bg-control px-4 py-2"
                  : "mx-4 my-2 max-w-[85%] self-start rounded-2xl bg-grouped px-4 py-2"
              }
            >
              <Typography.Paragraph selectable>{row.text}</Typography.Paragraph>
            </View>
          ))}
        </ScrollView>
        <SettingsNote>{t("mobile.agent.independent.tools")}</SettingsNote>
        {thread.status === "busy" ? (
          <SettingsNote>{t("mobile.agent.independent.status.busy")}</SettingsNote>
        ) : (
          directory.peers.map((peer) => (
            <Button key={peer.id} variant="ghost" isDisabled={view.pending} onPress={() => confirmMove(peer.id)}>
              <Button.Label>
                {thread.status === "moving"
                  ? t("mobile.agent.independent.retry")
                  : t("mobile.agent.independent.transferTitle")}{" "}
                · {peer.id}
              </Button.Label>
            </Button>
          ))
        )}
        <ChatComposer
          agentName={directory.agents.find((a) => a.id === thread.agentId)?.name ?? thread.title}
          mentionAgents={[]}
          action={action}
          actionForeground={actionForeground}
          bottomInset={insets.bottom}
          disabled={view.pending || thread.status !== "idle"}
          draft={draft}
          fallbackBackground={background}
          foreground={foreground}
          liquidGlassAvailable={false}
          muted={muted}
          raised={raised}
          onChangeDraft={setDraft}
          onSend={(text) =>
            void session.send(text, randomUUID()).then((sent) => {
              if (sent) setDraft("");
              else {
                setDraft(text);
                setFailures((n) => n + 1);
              }
            })
          }
          keyboardProgress={keyboardProgress}
          sendRetryVersion={failures}
          replyTarget={null}
          replyFocusVersion={0}
          onCancelReply={() => undefined}
        />
      </KeyboardAvoidingView>
    );
  return (
    <SettingsContent headerOverlaysContent={false}>
      <SettingsNote>{t("mobile.agent.independent.subtitle", { origin: directory.machineId })}</SettingsNote>
      {note ? <SettingsNote>{note}</SettingsNote> : null}
      {directory.canMigrate &&
      agentId &&
      taskId !== undefined &&
      !session.migrated(agentId, taskId === "main" ? null : taskId) &&
      directory.agents.some((a) => a.id === agentId) ? (
        <Button
          isDisabled={view.pending}
          onPress={() =>
            Alert.alert(
              t("mobile.agent.independent.migrateTitle", { origin: directory.machineId }),
              t("mobile.agent.independent.migrateBody", { origin: directory.machineId }),
              [
                { text: t("mobile.agent.independent.migrateCancel"), style: "cancel" },
                {
                  text: t("mobile.agent.independent.migrateConfirm"),
                  onPress: () => void session.migrate(agentId, taskId === "main" ? null : taskId),
                },
              ],
            )
          }
        >
          <Button.Label>{t("mobile.agent.independent.migrateTitle", { origin: directory.machineId })}</Button.Label>
        </Button>
      ) : null}
      <SettingsSection>
        {directory.threads.map((item) => (
          <SettingsRow
            key={item.id}
            disclosure
            accessibilityLabel={t("mobile.agent.independent.openThread", { title: item.title })}
            disabled={view.pending || item.owner !== directory.machineId}
            onPress={() => void session.select(item.id)}
          >
            <Typography.Paragraph numberOfLines={1}>
              {item.title} · {item.owner}
            </Typography.Paragraph>
          </SettingsRow>
        ))}
      </SettingsSection>
      <SheetFormField label={t("mobile.agent.independent.newTitle")} value={title} onChangeText={setTitle} />
      {directory.agents.map((agent) => (
        <Button
          key={agent.id}
          isDisabled={!title.trim() || view.pending}
          onPress={() => void session.create(agent.id, title)}
        >
          <Button.Label>
            {t("mobile.agent.independent.create")} · {agent.name}
          </Button.Label>
        </Button>
      ))}
      <Button variant="ghost" onPress={disconnect}>
        <Button.Label>{t("mobile.agent.independent.disconnect")}</Button.Label>
      </Button>
    </SettingsContent>
  );
}
