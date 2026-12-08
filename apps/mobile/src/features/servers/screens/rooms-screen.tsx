import type { RoomMemory, RoomMessage, RoomSummary, RoomsRequest, RoomsResult } from "@pokebots/contracts/rooms";
import * as Clipboard from "expo-clipboard";
import { router, Stack, useIsFocused, useLocalSearchParams } from "expo-router";
import { Button, TextArea, Typography } from "heroui-native";
import { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useMobileWorkspace } from "@/features/workspace/context/mobile-workspace-context";
import { IntegrationProfiles } from "@/shared/components/integration-profiles";
import { SheetFormField } from "@/shared/components/sheet-form-field";
import { useText } from "@/shared/lib/text";
import { useAppForeground } from "@/shared/lib/use-app-foreground";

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
  const { roomsRequest: request, canUseRooms, servers } = useMobileWorkspace();
  const roomsRequest = useCallback(
    (input: RoomsRequest, id: string) => request(input, id, native ? "native" : undefined),
    [request, native],
  );
  const { t, format, errorMessage } = useText();
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const visible = focused && foreground;
  const [state, setState] = useState<{
    showDetails?: boolean;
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
    const detail = await roomsRequest({ kind: "detail", roomId: room.id }, serverId);
    patch({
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
    async function listen() {
      try {
        const first = await roomsRequest(
          { kind: "read", roomId: id, since: 0, ...(thread === undefined ? {} : { thread }) },
          serverId,
        );
        if (stopped) return;
        let cursor = Math.max(0, ...(first.messages ?? []).map((message) => message.id));
        patch({ messages: first.messages ?? [] });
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
  }, [serverId, supported, visible, state.room?.id, state.thread, roomsRequest, patch, errorMessage, t]);
  const button = (label: string, run: () => Promise<void> | void) => (
    <Button
      variant="ghost"
      isDisabled={state.busy}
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
  const room = state.room;
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <Stack.Screen options={{ title: room?.name ?? t("rooms.title") }} />
      <FlatList
        data={room && state.tab === "messages" ? state.messages : []}
        keyExtractor={(message) => String(message.id)}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        contentContainerClassName="px-5 pb-4 gap-3"
        ListHeaderComponent={
          <View className="gap-4">
            {room ? null : builtIn ? (
              <IntegrationProfiles native={native} onSelect={onSelect} />
            ) : (
              <Typography.Paragraph className="text-muted">{t("rooms.hostAccount")}</Typography.Paragraph>
            )}
            {state.error ? <Typography.Paragraph accessibilityRole="alert">{state.error}</Typography.Paragraph> : null}
            {!supported ? (
              <Typography.Paragraph>{t("rooms.error")}</Typography.Paragraph>
            ) : !state.connected && state.loaded ? (
              <>
                {button(t("rooms.signIn"), () =>
                  router.push({ pathname: "/server-marketplace", params: { serverId } }),
                )}
                <Typography.Paragraph>{t("rooms.connect")}</Typography.Paragraph>
              </>
            ) : !room ? (
              <>
                {state.loaded && state.rooms.length === 0 ? (
                  <Typography.Paragraph>{t("rooms.empty")}</Typography.Paragraph>
                ) : null}
                <View>
                  {state.rooms.map((item) => (
                    <Pressable
                      key={item.id}
                      accessibilityRole="button"
                      disabled={state.busy}
                      className="min-h-16 flex-row items-center gap-3 border-b border-grouped-border py-3"
                      onPress={() => void act(() => open(item))}
                    >
                      <View className="size-10 items-center justify-center rounded-full bg-grouped" accessible={false}>
                        <Typography className="font-semibold">
                          {Array.from(item.name.trim())[0]?.toUpperCase()}
                        </Typography>
                      </View>
                      <View className="min-w-0 flex-1 gap-1">
                        <Typography className="font-semibold">{item.name}</Typography>
                        {item.paused || item.notice ? (
                          <Typography type="body-xs" className="text-grouped-secondary" numberOfLines={1}>
                            {item.paused ? t("rooms.paused") : item.notice}
                          </Typography>
                        ) : null}
                      </View>
                      {item.unread ? (
                        <Typography type="body-xs" className="rounded-full bg-grouped px-2 py-1">
                          {format.number(item.unread)}
                        </Typography>
                      ) : null}
                    </Pressable>
                  ))}
                </View>
                <View className="flex-row">
                  {button(t("rooms.create"), () => patch({ form: "create" }))}
                  {button(t("rooms.join"), () => patch({ form: "join" }))}
                </View>
                {state.form === "create" ? (
                  <>
                    {field(t("rooms.name"), state.name, (name) => patch({ name }), 100)}
                    {button(t("rooms.create"), async () => {
                      const result = await roomsRequest({ kind: "create", name: state.name, notice: "" }, serverId);
                      await load();
                      if (result.room) await open(result.room);
                    })}
                  </>
                ) : null}
                {state.form === "join" ? (
                  <>
                    {field(t("rooms.link"), state.invite, (invite) => patch({ invite }), 2048)}
                    {button(t("rooms.join"), async () => {
                      const result = await roomsRequest({ kind: "join", invite: state.invite }, serverId);
                      await load();
                      if (result.room) await open(result.room);
                    })}
                  </>
                ) : null}
                {state.form ? button(t("common.cancel"), () => patch({ form: null })) : null}
              </>
            ) : (
              <>
                <View className="flex-row flex-wrap justify-between">
                  {button(t("rooms.back"), () => {
                    patch({ room: null });
                    return load();
                  })}
                  {button(t("mobile.workspace.rooms.details"), () => patch({ showDetails: !state.showDetails }))}
                </View>
                <View className="flex-row flex-wrap gap-1 rounded-2xl bg-grouped p-1">
                  {(["messages", "memory", "tasks"] as const).map((tab) => (
                    <Button
                      key={tab}
                      size="sm"
                      variant={state.tab === tab ? "secondary" : "ghost"}
                      accessibilityState={{ selected: state.tab === tab }}
                      onPress={() => patch({ tab })}
                    >
                      {t(tab === "messages" ? "rooms.messages" : tab === "memory" ? "rooms.memory" : "rooms.tasks")}
                    </Button>
                  ))}
                </View>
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
                    {room.role === "owner"
                      ? button(t("rooms.invite"), async () => {
                          const result = await roomsRequest({ kind: "invite", roomId: room.id }, serverId);
                          if (result.invite && (await Clipboard.setStringAsync(result.invite)))
                            patch({ copiedInvite: true });
                        })
                      : null}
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
                    {state.copiedInvite ? <Typography>{t("mobile.workspace.rooms.inviteCopied")}</Typography> : null}
                  </View>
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
                    {button(t("common.save"), () =>
                      mutate({ kind: "memory", roomId: room.id, ...state.memory, base_version: state.memory.version }),
                    )}
                  </>
                ) : null}
                {state.tab === "tasks" ? (
                  <>
                    {field(t("rooms.taskTitle"), state.task, (task) => patch({ task }), 200)}
                    {button(t("rooms.addTask"), () =>
                      mutate({ kind: "task-create", roomId: room.id, title: state.task }),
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
        renderItem={({ item }) => (
          <View className="items-start gap-2 rounded-2xl bg-grouped px-4 py-3">
            <Typography.Paragraph className="font-semibold">{item.author}</Typography.Paragraph>
            <Typography.Paragraph>{item.body}</Typography.Paragraph>
            {button(t("rooms.reply"), () => patch({ thread: item.thread ?? item.id }))}
          </View>
        )}
      />
      {room && state.connected && state.tab === "messages" ? (
        <View className="gap-2 border-t border-grouped-border bg-background px-4 pt-2 pb-safe-offset-2">
          {state.thread === undefined ? null : (
            <View className="flex-row flex-wrap items-center justify-between">
              <Typography type="body-xs">{t("mobile.workspace.rooms.replying")}</Typography>
              {button(t("common.cancel"), () => patch({ thread: undefined }))}
            </View>
          )}
          <View className="flex-row items-center gap-2 rounded-2xl bg-grouped p-2">
            <TextArea
              accessibilityLabel={t("rooms.message")}
              placeholder={t("rooms.message")}
              value={state.body}
              onChangeText={(body) => patch({ body })}
              maxLength={10000}
              multiline
              style={{ height: 56 }}
              className="min-w-0 flex-1 border-0 bg-transparent shadow-none"
              editable={!state.busy}
            />
            <Button
              size="sm"
              isDisabled={state.busy || !state.body.trim()}
              onPress={() =>
                void act(async () => {
                  await mutate({
                    kind: "send",
                    roomId: room.id,
                    body: state.body,
                    ...(state.thread === undefined ? {} : { thread: state.thread }),
                  });
                  patch({ body: "" });
                })
              }
            >
              {t("rooms.send")}
            </Button>
          </View>
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}
