import { avatarHeadColor } from "@pokebots/brand/bloub-avatar";
import type { RoomMemory, RoomMessage, RoomSummary, RoomsRequest, RoomsResult } from "@pokebots/contracts/rooms";
import * as Clipboard from "expo-clipboard";
import { router, Stack, useIsFocused, useLocalSearchParams } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { Button, TextArea, Typography } from "heroui-native";
import ArrowUp from "lucide-react-native/icons/arrow-up";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import Info from "lucide-react-native/icons/info";
import MessageSquareReply from "lucide-react-native/icons/message-square-reply";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCSSVariable } from "uniwind";
import { useSharedRoomState } from "@/features/rooms-shared/model/use-shared-rooms";
import { useMobileWorkspace } from "@/features/workspace/context/mobile-workspace-context";
import { IntegrationProfiles } from "@/shared/components/integration-profiles";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { isIOS } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";
import { MIRROR_IN_RTL } from "@/shared/lib/text-direction";
import { useAppForeground } from "@/shared/lib/use-app-foreground";

function RoomInitial({ name, seed }: { name: string; seed: string }) {
  return (
    <View
      className="size-9 items-center justify-center overflow-hidden rounded-full"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View className="absolute inset-0 opacity-30" style={{ backgroundColor: avatarHeadColor(seed, null) }} />
      <Typography weight="semibold">{Array.from(name.trim())[0]?.toUpperCase()}</Typography>
    </View>
  );
}

export function RoomsScreen() {
  const { serverId = "" } = useLocalSearchParams<{ serverId: string }>();
  const { canUseDirectRooms, canUsePokebotsIntegrations } = useMobileWorkspace();
  const [native, onSelect] = useState(false);
  const builtIn = canUseDirectRooms || canUsePokebotsIntegrations(serverId);
  const profile = builtIn && native ? "native" : undefined;
  return (
    <RoomsServerScreen
      key={JSON.stringify([serverId, builtIn, profile])}
      serverId={serverId}
      builtIn={builtIn}
      native={profile === "native"}
      onSelect={onSelect}
    />
  );
}

function RoomsServerScreen({
  serverId,
  builtIn,
  native,
  onSelect,
}: {
  serverId: string;
  builtIn: boolean;
  native: boolean;
  onSelect: (native: boolean) => void;
}) {
  const { roomsRequest: request, canUseRooms, canShareRooms, servers } = useMobileWorkspace();
  const roomsRequest = useCallback(
    (input: RoomsRequest, id: string) => request(input, id, native ? "native" : undefined),
    [request, native],
  );
  const { t, format, errorMessage } = useText();
  const insets = useSafeAreaInsets();
  const muted = String(useCSSVariable("--pokebots-text-muted"));
  const actionForeground = String(useCSSVariable("--pokebots-action-foreground"));
  const list = useRef<FlatList<RoomMessage | RoomSummary>>(null);
  const follow = useRef(true);
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const visible = focused && foreground;
  const [state, setState] = useState<{
    showDetails?: boolean;
    showAccount?: boolean;
    reading?: boolean;
    pollVersion: number;
    notice: string;
    copiedInvite?: boolean;
    form: "create" | "join" | null;
    rooms: readonly RoomSummary[];
    room: RoomSummary | null;
    messages: readonly RoomMessage[];
    detail: RoomsResult;
    connected: boolean;
    loaded: boolean;
    busy: boolean;
    error: string;
    tab: "messages" | "memory" | "tasks";
    body: string;
    thread?: number;
    name: string;
    invite: string;
    memory: RoomMemory;
    task: string;
    reason: string;
  }>({
    form: null,
    notice: "",
    pollVersion: 0,
    rooms: [],
    room: null,
    messages: [],
    detail: { connected: false },
    connected: false,
    loaded: false,
    busy: false,
    error: "",
    tab: "messages",
    body: "",
    name: "",
    invite: "",
    memory: { version: 0, about: "", decided: "", open: "" },
    task: "",
    reason: "",
  });
  const server = servers.find((item) => item.id === serverId);
  // Shared rooms use the linked account of a server that this person owns.
  const shared = !native && server?.role === "owner" && canShareRooms(serverId);
  const sharedState = useSharedRoomState(shared ? serverId : undefined).data;
  const supported = canUseRooms(serverId) && (builtIn || server?.role === "owner" || server?.role === "admin");
  const patch = useCallback((value: Partial<typeof state>) => setState((old) => ({ ...old, ...value })), []);
  async function load() {
    const result = await roomsRequest({ kind: "list" }, serverId);
    patch({ rooms: result.rooms ?? [], connected: result.connected, loaded: true });
  }
  async function act(run: () => Promise<void>) {
    if (state.busy) return;
    patch({ busy: true, error: "" });
    try {
      await run();
    } catch (error) {
      patch({ error: errorMessage(error, t("rooms.error")) });
    } finally {
      patch({ busy: false });
    }
  }
  async function open(room: RoomSummary) {
    // A room with a chat on this server opens that chat: one composer for one room.
    const channelId = sharedState?.open?.find((item) => item.roomId === room.id)?.channelId;
    if (channelId) {
      router.push({ pathname: "/channel/[channelId]", params: { channelId, serverId } });
      return;
    }
    const detail = await roomsRequest({ kind: "detail", roomId: room.id }, serverId);
    follow.current = true;
    patch({
      reading: true,
      form: null,
      showAccount: false,
      task: "",
      reason: "",
      room: detail.room ?? room,
      detail,
      connected: detail.connected,
      messages: [],
      tab: "messages",
      showDetails: false,
      copiedInvite: false,
      body: "",
      thread: undefined,
      memory: detail.memory ?? { version: 0, about: "", decided: "", open: "" },
    });
  }
  async function mutate(input: RoomsRequest) {
    const result = await roomsRequest(input, serverId);
    patch({ connected: result.connected });
    if (state.room) {
      const detail = await roomsRequest({ kind: "detail", roomId: state.room.id }, serverId);
      patch({ detail, memory: detail.memory ?? state.memory, room: detail.room ?? state.room });
    }
  }
  useEffect(() => {
    let stopped = false;
    if (supported && visible)
      void roomsRequest({ kind: "list" }, serverId)
        .then((result) => {
          if (!stopped) patch({ rooms: result.rooms ?? [], connected: result.connected, loaded: true });
        })
        .catch((error) => {
          if (!stopped) patch({ error: errorMessage(error, t("rooms.error")) });
        });
    return () => {
      stopped = true;
    };
  }, [serverId, supported, visible, roomsRequest, patch, errorMessage, t]);
  useEffect(() => {
    let stopped = false;
    const roomId = state.room?.id;
    if (!roomId || !supported || !visible) return;
    const id = roomId;
    const thread = state.thread;
    // A retry starts a new read without clearing the unsent message.
    if (state.pollVersion) patch({ reading: true });
    async function listen() {
      try {
        const first = await roomsRequest(
          { kind: "read", roomId: id, since: 0, ...(thread === undefined ? {} : { thread }) },
          serverId,
        );
        if (stopped) return;
        let cursor = Math.max(0, ...(first.messages ?? []).map((message) => message.id));
        patch({ messages: first.messages ?? [], reading: false });
        while (!stopped) {
          const result = await roomsRequest({ kind: "wait", roomId: id, since: cursor }, serverId);
          if (stopped) return;
          if (!result.connected) {
            patch({ connected: false });
            return;
          }
          const messages = result.messages ?? [];
          cursor = Math.max(cursor, ...messages.map((message) => message.id));
          setState((old) => ({
            ...old,
            room: result.room ?? old.room,
            messages: [
              ...new Map(
                [
                  ...old.messages,
                  ...messages.filter(
                    (message) => thread === undefined || message.thread === thread || message.id === thread,
                  ),
                ].map((message) => [message.id, message]),
              ).values(),
            ].sort((a, b) => a.id - b.id),
          }));
        }
      } catch (error) {
        if (!stopped) patch({ error: errorMessage(error, t("rooms.error")) });
      }
    }
    void listen();
    return () => {
      stopped = true;
    };
  }, [
    serverId,
    supported,
    visible,
    state.room?.id,
    state.thread,
    state.pollVersion,
    roomsRequest,
    patch,
    errorMessage,
    t,
  ]);
  useEffect(() => {
    if (!state.copiedInvite) return;
    const handle = setTimeout(() => patch({ copiedInvite: false }), 2000);
    return () => clearTimeout(handle);
  }, [state.copiedInvite, patch]);
  const button = (
    label: string,
    run: () => Promise<void> | void,
    variant: "primary" | "secondary" | "ghost" = "ghost",
    disabled = false,
  ) => (
    <Button
      variant={variant}
      isDisabled={state.busy || disabled}
      onPress={() =>
        void act(async () => {
          await run();
        })
      }
    >
      <Button.Label>{label}</Button.Label>
    </Button>
  );
  const field = (
    label: string,
    value: string,
    onChangeText: (value: string) => void,
    maxLength: number,
    multiline = false,
  ) => (
    <SheetFormField
      label={label}
      value={value}
      onChangeText={onChangeText}
      maxLength={maxLength}
      multiline={multiline}
    />
  );
  const room = state.connected && supported ? state.room : null;
  const chatting = room !== null && state.tab === "messages";
  const creating = state.form === "create";
  const rows = !state.connected || !supported || state.form ? [] : !room ? state.rooms : chatting ? state.messages : [];
  const copyInvite = async () => {
    if (!room) return;
    patch({ copiedInvite: false });
    const result = await roomsRequest({ kind: "invite", roomId: room.id }, serverId);
    if (result.invite && (await Clipboard.setStringAsync(result.invite, { android: { isSensitive: true } }))) {
      patch({ copiedInvite: true });
    }
  };
  usePreventRemove(Boolean(room || state.form), () => {
    if (state.busy) return;
    if (state.form) {
      patch({ form: null });
      return;
    }
    patch({ room: null, thread: undefined });
    void act(load);
  });
  const hasDetails = Boolean(room?.notice || state.detail.agents?.length);
  const toggleDetails = () => {
    patch({ showDetails: !state.showDetails });
    if (!state.showDetails) list.current?.scrollToOffset({ offset: 0 });
  };
  const inviteLabel = t(state.copiedInvite ? "mobile.workspace.rooms.inviteCopied" : "rooms.invite");
  const failure = state.error ? (
    <View className="items-start gap-2">
      <Typography.Paragraph accessibilityRole="alert">{state.error}</Typography.Paragraph>
      {button(t("rooms.retry"), async () => {
        if (!room) return load();
        const detail = await roomsRequest({ kind: "detail", roomId: room.id }, serverId);
        patch({ detail, connected: detail.connected, pollVersion: state.pollVersion + 1 });
      })}
    </View>
  ) : null;
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <Stack.Screen options={{ title: room?.name ?? t("rooms.title"), headerTransparent: !room }} />
      {isIOS && room && (room.role === "owner" || hasDetails) ? (
        <Stack.Toolbar placement="right">
          {room.role === "owner" ? (
            <Stack.Toolbar.Button
              icon={state.copiedInvite ? "checkmark" : "link"}
              accessibilityLabel={inviteLabel}
              disabled={state.busy}
              onPress={() => void act(copyInvite)}
            />
          ) : null}
          {hasDetails ? (
            <Stack.Toolbar.Button
              icon={state.showDetails ? "info.circle.fill" : "info.circle"}
              accessibilityLabel={t("mobile.workspace.rooms.details")}
              onPress={toggleDetails}
            />
          ) : null}
        </Stack.Toolbar>
      ) : null}
      <View className="flex-1" style={{ marginLeft: insets.left, marginRight: insets.right }}>
        <View className="w-full max-w-3xl flex-1 self-center">
          {room ? (
            <View className="gap-1 border-b border-grouped-border px-3 pb-2">
              {failure}
              {shared && sharedState?.connected ? (
                <Button
                  variant="secondary"
                  onPress={() =>
                    router.push({
                      pathname: "/room-invitation",
                      params: { roomId: room.id, roomName: room.name, serverId },
                    })
                  }
                >
                  <Button.Label>{t("mobile.channel.room.openWithBots")}</Button.Label>
                </Button>
              ) : null}
              {!isIOS && (room.role === "owner" || hasDetails) ? (
                <View className="flex-row flex-wrap items-center justify-between">
                  {room.role === "owner" ? button(inviteLabel, copyInvite, "secondary") : null}
                  {hasDetails ? (
                    <Button
                      isIconOnly
                      variant="ghost"
                      accessibilityLabel={t("mobile.workspace.rooms.details")}
                      accessibilityState={{ expanded: state.showDetails ?? false }}
                      onPress={toggleDetails}
                    >
                      <Info size={20} color={muted} />
                    </Button>
                  ) : null}
                </View>
              ) : null}
              <View className="flex-row flex-wrap gap-1">
                {(["messages", "memory", "tasks"] as const).map((tab) => (
                  <Button
                    key={tab}
                    size="sm"
                    variant={state.tab === tab ? "secondary" : "ghost"}
                    accessibilityState={{ selected: state.tab === tab }}
                    onPress={() => {
                      follow.current = true;
                      patch({ tab, showDetails: false });
                    }}
                  >
                    <Button.Label>
                      {t(tab === "messages" ? "rooms.messages" : tab === "memory" ? "rooms.memory" : "rooms.tasks")}
                    </Button.Label>
                  </Button>
                ))}
              </View>
            </View>
          ) : null}
          <FlatList<RoomMessage | RoomSummary>
            ref={list}
            key={room ? room.id + state.tab : "rooms"}
            data={rows}
            keyExtractor={(item) => String(item.id)}
            contentInsetAdjustmentBehavior="automatic"
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            contentContainerClassName="px-4 pb-4"
            onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
              if (chatting) follow.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 48;
            }}
            onContentSizeChange={() => {
              if (chatting && follow.current && !state.showDetails && state.messages.length)
                list.current?.scrollToEnd({ animated: false });
            }}
            ListHeaderComponent={
              <View className="gap-3 py-3">
                {!room && failure}
                {!supported ? (
                  <Typography.Paragraph>{t("rooms.unavailable")}</Typography.Paragraph>
                ) : !room ? (
                  <>
                    {state.connected && !state.form ? (
                      <>
                        <Typography.Paragraph className="text-muted">{t("rooms.summary")}</Typography.Paragraph>
                        <View className="flex-row flex-wrap gap-2">
                          {button(t("rooms.create"), () => patch({ form: "create" }), "primary")}
                          {button(t("rooms.join"), () => patch({ form: "join" }), "secondary")}
                        </View>
                      </>
                    ) : null}
                    {builtIn ? (
                      <>
                        {state.connected && !state.form ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityState={{ expanded: state.showAccount ?? false }}
                            className="min-h-11 flex-row items-center gap-1 self-start"
                            onPress={() => patch({ showAccount: !state.showAccount })}
                          >
                            <Typography type="body-sm" className="text-muted">
                              {t(native ? "common.integrationNative" : "common.integrationLinked")}
                            </Typography>
                            <ChevronDown size={14} color={muted} />
                          </Pressable>
                        ) : null}
                        {(state.showAccount && !state.form) || (!state.connected && (state.loaded || state.error)) ? (
                          <IntegrationProfiles native={native} onSelect={onSelect} />
                        ) : null}
                      </>
                    ) : (
                      <Typography type="body-xs" className="text-muted">
                        {t("rooms.hostAccount")}
                      </Typography>
                    )}
                    {!state.loaded && !state.error ? (
                      <Typography.Paragraph>{t("common.loading")}</Typography.Paragraph>
                    ) : null}
                    {!state.connected && state.loaded ? (
                      <>
                        <Typography.Paragraph>{t("rooms.connect")}</Typography.Paragraph>
                        {button(
                          t("rooms.signIn"),
                          () => router.push({ pathname: "/server-marketplace", params: { serverId } }),
                          "primary",
                        )}
                      </>
                    ) : null}
                    {state.connected && !state.form && state.rooms.length === 0 ? (
                      <Typography.Paragraph className="py-8 text-center text-muted">
                        {t("rooms.empty")}
                      </Typography.Paragraph>
                    ) : null}
                    {state.connected && state.form ? (
                      <>
                        {creating ? (
                          <>
                            {field(t("rooms.name"), state.name, (name) => patch({ name }), 100)}
                            {field(t("rooms.notice"), state.notice, (notice) => patch({ notice }), 2000, true)}
                          </>
                        ) : (
                          <SheetFormField
                            label={t("rooms.link")}
                            value={state.invite}
                            autoCapitalize="none"
                            autoCorrect={false}
                            maxLength={2048}
                            onChangeText={(invite) => patch({ invite })}
                          />
                        )}
                        <View className="flex-row flex-wrap gap-2">
                          {button(
                            t(creating ? "rooms.create" : "rooms.join"),
                            async () => {
                              const result = await roomsRequest(
                                creating
                                  ? { kind: "create", name: state.name, notice: state.notice }
                                  : { kind: "join", invite: state.invite },
                                serverId,
                              );
                              if (!result.connected) {
                                patch({ connected: false });
                                return;
                              }
                              patch({ form: null, name: "", notice: "", invite: "" });
                              await load();
                              if (result.room) await open(result.room);
                            },
                            "primary",
                            !(creating ? state.name.trim() : state.invite.trim()),
                          )}
                          {button(t("common.cancel"), () => patch({ form: null }))}
                        </View>
                      </>
                    ) : null}
                  </>
                ) : (
                  <>
                    {room.paused ? (
                      <>
                        <Typography.Paragraph>{t("rooms.paused")}</Typography.Paragraph>
                        {room.role === "owner"
                          ? button(t("rooms.resume"), () => mutate({ kind: "resume", roomId: room.id }))
                          : null}
                      </>
                    ) : null}
                    {state.showDetails ? (
                      <View className="gap-2 rounded-2xl bg-grouped p-4">
                        {room.notice ? <Typography.Paragraph>{room.notice}</Typography.Paragraph> : null}
                        {state.detail.agents?.map((agent) => (
                          <Typography.Paragraph key={agent.label}>
                            {agent.label}{" "}
                            {agent.status === "working"
                              ? t("rooms.working")
                              : agent.status === "needs_you"
                                ? t("rooms.needsYou")
                                : agent.status === "done"
                                  ? t("rooms.done")
                                  : ""}{" "}
                            {agent.status_note}
                          </Typography.Paragraph>
                        ))}
                      </View>
                    ) : null}
                    {chatting && !state.messages.length && !state.error ? (
                      <Typography.Paragraph className="py-8 text-center text-muted">
                        {t(state.reading ? "common.loading" : "rooms.firstMessage")}
                      </Typography.Paragraph>
                    ) : null}
                    {state.tab === "memory" ? (
                      <>
                        {(["about", "decided", "open"] as const).map((part) => (
                          <View key={part}>
                            {field(
                              t(part === "about" ? "rooms.about" : part === "decided" ? "rooms.decided" : "rooms.open"),
                              state.memory[part],
                              (value) => patch({ memory: { ...state.memory, [part]: value } }),
                              1000,
                              true,
                            )}
                          </View>
                        ))}
                        {button(
                          t("common.save"),
                          () =>
                            mutate({
                              kind: "memory",
                              roomId: room.id,
                              ...state.memory,
                              base_version: state.memory.version,
                            }),
                          "primary",
                        )}
                      </>
                    ) : null}
                    {state.tab === "tasks" ? (
                      <>
                        {field(t("rooms.taskTitle"), state.task, (task) => patch({ task }), 200)}
                        {button(
                          t("rooms.addTask"),
                          () => mutate({ kind: "task-create", roomId: room.id, title: state.task }),
                          "primary",
                          !state.task.trim(),
                        )}
                        {field(t("rooms.reason"), state.reason, (reason) => patch({ reason }), 500)}
                        {state.detail.tasks?.map((task) => (
                          <View key={task.id} className="gap-2">
                            <Typography.Paragraph>
                              {task.title} ·{" "}
                              {t(
                                task.status === "pending"
                                  ? "rooms.pending"
                                  : task.status === "in_progress"
                                    ? "rooms.inProgress"
                                    : task.status === "blocked"
                                      ? "rooms.blocked"
                                      : "rooms.done",
                              )}
                            </Typography.Paragraph>
                            <Typography.Paragraph>{task.claimed_by ?? task.blocked_reason}</Typography.Paragraph>
                            {(task.status === "in_progress"
                              ? task.mine
                                ? (["renew", "done", "block", "release"] as const)
                                : []
                              : task.status === "done"
                                ? []
                                : (["claim"] as const)
                            ).map((action) => (
                              <View key={action}>
                                {button(
                                  t(
                                    action === "claim"
                                      ? "rooms.claim"
                                      : action === "renew"
                                        ? "rooms.renew"
                                        : action === "done"
                                          ? "rooms.done"
                                          : action === "block"
                                            ? "rooms.block"
                                            : "rooms.release",
                                  ),
                                  () =>
                                    mutate({
                                      kind: "task-action",
                                      roomId: room.id,
                                      taskId: task.id,
                                      action,
                                      reason: state.reason,
                                    }),
                                )}
                              </View>
                            ))}
                          </View>
                        ))}
                      </>
                    ) : null}
                  </>
                )}
              </View>
            }
            renderItem={({ item }) =>
              "body" in item ? (
                <View className="flex-row items-start gap-3 py-2">
                  <RoomInitial name={item.author} seed={item.author} />
                  <View className="min-w-0 shrink gap-1 rounded-grouped bg-grouped px-3 pb-3">
                    <View className="flex-row flex-wrap items-center gap-2">
                      <Typography weight="semibold" className="shrink">
                        {item.author}
                      </Typography>
                      {item.at && Number.isFinite(Date.parse(item.at)) ? (
                        <Typography type="body-xs" className="text-muted">
                          {format.date(new Date(item.at), { timeStyle: "short" })}
                        </Typography>
                      ) : null}
                      <Button
                        isIconOnly
                        variant="ghost"
                        accessibilityLabel={t("rooms.reply")}
                        onPress={() => {
                          const thread = item.thread ?? item.id;
                          if (thread === state.thread) return;
                          follow.current = true;
                          patch({ thread, messages: [], reading: true, showDetails: false });
                        }}
                      >
                        <MessageSquareReply size={16} color={muted} style={MIRROR_IN_RTL} />
                      </Button>
                    </View>
                    <Typography.Paragraph selectable>{item.body}</Typography.Paragraph>
                  </View>
                </View>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  disabled={state.busy}
                  className="min-h-14 flex-row items-center gap-3 rounded-xl py-2 active:bg-grouped"
                  onPress={() => void act(() => open(item))}
                >
                  <RoomInitial name={item.name} seed={item.id} />
                  <View className="min-w-0 flex-1">
                    <Typography weight="medium" numberOfLines={1}>
                      {item.name}
                    </Typography>
                    {item.paused || item.needs_you || item.notice ? (
                      <Typography type="body-xs" className="text-muted" numberOfLines={1}>
                        {item.paused
                          ? t("rooms.paused")
                          : item.needs_you
                            ? `${t("rooms.needsYou")} ${format.number(item.needs_you)}`
                            : item.notice}
                      </Typography>
                    ) : null}
                  </View>
                  {item.unread ? (
                    <Typography type="body-xs" className="rounded-full bg-action px-2 py-1 text-action-foreground">
                      {format.number(item.unread)}
                    </Typography>
                  ) : null}
                </Pressable>
              )
            }
          />
          {room && chatting ? (
            <View className="gap-2 bg-sheet px-4 pt-2 pb-safe-offset-2">
              {state.thread === undefined ? null : (
                <View className="flex-row flex-wrap items-center justify-between">
                  <Typography type="body-xs">{t("mobile.workspace.rooms.replying")}</Typography>
                  {button(t("rooms.all"), () => {
                    follow.current = true;
                    patch({ thread: undefined, messages: [], reading: true });
                  })}
                </View>
              )}
              <View className="flex-row items-center gap-2">
                <TextArea
                  accessibilityLabel={t("rooms.message")}
                  placeholder={t("rooms.message")}
                  value={state.body}
                  onChangeText={(body) => patch({ body })}
                  maxLength={10000}
                  multiline
                  style={{ height: 52 }}
                  className="min-w-0 flex-1 rounded-grouped bg-grouped"
                  editable={!state.busy}
                />
                <Button
                  isIconOnly
                  className="rounded-full"
                  accessibilityLabel={t("rooms.send")}
                  isDisabled={state.busy || !state.body.trim()}
                  onPress={() =>
                    void act(async () => {
                      const result = await roomsRequest(
                        {
                          kind: "send",
                          roomId: room.id,
                          body: state.body,
                          ...(state.thread === undefined ? {} : { thread: state.thread }),
                        },
                        serverId,
                      );
                      if (result.connected) {
                        follow.current = true;
                        patch({ body: "" });
                        list.current?.scrollToEnd({ animated: false });
                      } else patch({ connected: false });
                    })
                  }
                >
                  <ArrowUp size={20} color={actionForeground} />
                </Button>
              </View>
            </View>
          ) : null}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}
