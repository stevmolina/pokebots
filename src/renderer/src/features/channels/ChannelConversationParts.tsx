/*
 * The parts of the conversation view that only a channel has: its title, its settings, the work that
 * stopped, and the first screen of an empty channel. The view draws them in its slots and passes no
 * data, so each part reads the open channel from `useChannels()`.
 */

import type { ChannelPage } from "@pokebots/contracts/ipc";
import type { SharedRoomView } from "@pokebots/contracts/shared-rooms";
import { Button, ErrorReference, IconButton, UserPlus, Users } from "@pokebots/ui";
import { SettingsPanel, SettingsPanelContent, SettingsPanelHeader } from "@pokebots/ui/components/SettingsPanel";
import { ChannelAvatar, channelFaces } from "@pokebots/ui/features/channels/ChannelAvatar";
import { ChannelSharedBadge } from "@pokebots/ui/features/channels/ChannelBridgeParts";
import { ChannelStoppedTasks } from "@pokebots/ui/features/channels/ChannelStoppedTasks";
import { useText } from "@pokebots/ui/text";
import type { ComponentProps } from "@solidjs/web";
import { createEffect, createMemo, createSignal, createStore, For, Loading, lazy, Show } from "solid-js";
import { createSidePanelWidth, readSidePanelWidth, saveSidePanelWidth } from "../../components/side-panel-width";
import { AgentMemoriesSettings } from "../conversation/AgentMemoriesSettings";
import type { AgentRoutinesSettings as AgentRoutinesSettingsView } from "../conversation/AgentRoutinesSettings";
import type { ConversationChannelSettingsPaneProps } from "../conversation/conversation-types";
import { channelMemoriesPort } from "../conversation/memories-port";
import { desktopEventRoutinesApi } from "../conversation/routine-webhooks-api";
import { channelRoutinesPort, eventRoutinesPort } from "../conversation/routines-port";
import { peopleSummary } from "../shared-rooms/room-view";
import { ChannelBridgeSignIn } from "./ChannelBridgeSignIn";
import { ChannelEditor } from "./ChannelEditor";
import { stoppedChannelTasks } from "./channel-conversation-rows";
import { useChannels } from "./channels-context";

// The routines of a channel open from its settings, so their code loads then, as the agent settings do.
const LazyAgentRoutinesSettings = lazy(() =>
  import("../conversation/AgentRoutinesSettings").then((module) => ({ default: module.AgentRoutinesSettings })),
);
function AgentRoutinesSettings(props: ComponentProps<typeof AgentRoutinesSettingsView>) {
  return (
    <Loading>
      <LazyAgentRoutinesSettings {...props} />
    </Loading>
  );
}

/** Where the routines of a channel are kept, as for an agent. */
export interface ChannelRoutineHost {
  /** The host is this computer, so it keeps the routine settings that the released Team API drops. */
  localHost: () => boolean;
  /** The host saves the routines that run once: this computer, or a joined host with `routines-once-v1`. */
  onceSchedule: () => boolean;
  /** The desktop server whose event API this window may manage: owner, admin or this computer. */
  eventsServerId: () => string | undefined;
  /** Whether the `eventsServerId` host has `routine-recovery-v1`. */
  routineRecovery: () => boolean;
  /** Whether the `eventsServerId` host sends a test event to a webhook routine. */
  webhookTests: () => boolean;
  webhookSenderSecret: () => boolean;
}

function useOpenChannel(channelId: string) {
  const channels = useChannels();
  return () => {
    const page = channels.state.page;
    return page?.channel.id === channelId ? page : null;
  };
}

/** The failure of the last channel command, with a Retry that sends it again. */
export function ChannelErrorNotice() {
  const channels = useChannels();
  const { t, sourceText } = useText();
  return (
    <Show when={channels.state.error}>
      {(error) => (
        <p role="alert">
          {sourceText(error())}
          <ErrorReference reference={channels.state.errorReference} />
          <Button variant="ghost" onClick={() => void channels.retry()}>
            {t("common.retry")}
          </Button>
        </p>
      )}
    </Show>
  );
}

export function ChannelHeaderTitle(props: { channelId: string; onOpenSettings: () => void }) {
  const channels = useChannels();
  const { t, format } = useText();
  const page = useOpenChannel(props.channelId);
  return (
    <Show when={page()}>
      {(current) => (
        <>
          <Button
            variant="ghost"
            size="sm"
            class="conversation-title channel-title no-drag"
            aria-label={t(current().channel.room ? "sharedRooms.settings" : "channel.settings.title")}
            onClick={props.onOpenSettings}
            disabled={current().channel.archived}
          >
            <ChannelAvatar
              room={current().channel.room}
              members={channelFaces(current().channel)}
              agents={channels.agents()}
              icon={current().channel.icon}
              imageUrl={current().channel.imageUrl}
            />
            <span class="channel-header-copy">
              <h1 dir="auto">{current().channel.room?.name ?? current().channel.name}</h1>
              <Show when={!current().channel.room && current().channel.title.trim()}>
                {(title) => <span class="channel-header-title">{title()}</span>}
              </Show>
              {/* A room that I left or was removed from shows no people: the list is of before. */}
              <Show when={current().channel.room?.connection !== "removed" && current().channel.room}>
                {(room) => (
                  <span class="channel-header-title shared-header-people" title={peopleSummary(room(), t, format)}>
                    <Show when={current().channel.icon || current().channel.imageUrl}>
                      <Users aria-hidden="true" />
                    </Show>
                    <span class="sr-only">{t("sharedRooms.shared")}</span>
                    <span>{peopleSummary(room(), t, format)}</span>
                  </span>
                )}
              </Show>
              <Show when={!current().channel.room && current().channel.bridge}>
                {(bridge) => (
                  <ChannelSharedBadge
                    servers={bridge().servers}
                    roomName={bridge().roomName}
                    paused={bridge().paused}
                  />
                )}
              </Show>
            </span>
          </Button>
        </>
      )}
    </Show>
  );
}

/** "Invite people" beside the title. Only the owner of a room invites, while the server can reach it. */
export function ChannelHeaderActions(props: { channelId: string }) {
  const channels = useChannels();
  const { t } = useText();
  const page = useOpenChannel(props.channelId);
  const canInvite = () => {
    const room = page()?.channel.room;
    return room?.role === "owner" && room.connection === "ok" && channels.sharedRooms.supported();
  };
  return (
    <Show when={canInvite()}>
      <IconButton
        label={t("sharedRooms.addPeople")}
        variant="ghost"
        class="header-panel-toggle"
        onClick={() => channels.sharedRooms.show({ kind: "invite", channelId: props.channelId })}
      >
        <UserPlus aria-hidden="true" />
      </IconButton>
    </Show>
  );
}

export function ChannelEmptyState(props: { channelId: string }) {
  const channels = useChannels();
  const { t, format } = useText();
  const page = useOpenChannel(props.channelId);
  /** Who has an open invitation to a room that only I am in. Nothing until the host answers. */
  const [invited, setInvited] = createSignal<string[]>();
  const alone = () => page()?.channel.room?.people.length === 1;
  const reads = () => alone() && page()?.channel.room?.role === "owner" && channels.sharedRooms.supported();
  // Read when the state shows, and again when a dialog that may have invited someone closes.
  createEffect(
    () => Boolean(reads()) && channels.sharedRooms.state.dialog === null,
    (read) => {
      if (!read) return;
      void channels.sharedRooms.execute({ kind: "people", channelId: props.channelId }).then(
        (result) => setInvited((result.pending ?? []).map((invite) => invite.person.name)),
        () => setInvited([]),
      );
    },
  );
  /** The names to wait for. Empty when there is no open invitation, or nobody to ask. */
  const waiting = () => (reads() ? invited() : []);
  return (
    <Show when={page()}>
      {(current) => (
        <div class="channel-empty">
          <ChannelAvatar
            room={current().channel.room}
            members={channelFaces(current().channel)}
            agents={channels.agents()}
            icon={current().channel.icon}
            imageUrl={current().channel.imageUrl}
          />
          <h2 dir="auto">{current().channel.room?.name ?? current().channel.name}</h2>
          <Show when={alone() && waiting()}>
            {(names) => (
              <Show
                when={names().length === 0}
                fallback={<p>{t("sharedRooms.waitingFor", { names: format.list(names()) })}</p>}
              >
                <p>{t("sharedRooms.empty")}</p>
                <Show when={reads()}>
                  <Button
                    size="sm"
                    onClick={() => channels.sharedRooms.show({ kind: "invite", channelId: props.channelId })}
                  >
                    {t("sharedRooms.addPeople")}
                  </Button>
                </Show>
              </Show>
            )}
          </Show>
          <Show when={!current().channel.room && current().channel.title}>
            <p class="channel-empty-title">{current().channel.title}</p>
          </Show>
          <Show when={current().channel.instructions}>
            <p>{current().channel.instructions}</p>
          </Show>
        </div>
      )}
    </Show>
  );
}

export function ChannelAboveComposer(props: { channelId: string }) {
  const channels = useChannels();
  const { t } = useText();
  const page = useOpenChannel(props.channelId);
  const name = (id: string | null) =>
    channels.agents().find((agent) => agent.id === id)?.name ?? t("sidebar.section.unassigned");
  const resumeTask = (taskId: string, recipientAgentId: string | null, operationId: string) =>
    channels.recoverTask({
      type: recipientAgentId ? "reassign" : "resume",
      operationId,
      channelId: props.channelId,
      taskId,
      recipientAgentId,
    });
  const cancelTask = (taskId: string, operationId: string) =>
    channels.recoverTask({
      type: "cancel",
      operationId,
      channelId: props.channelId,
      taskId,
      recipientAgentId: null,
    });
  const onCancel = () => (channels.taskCancelSupported() ? cancelTask : undefined);
  /** Why queued requests do not start, once for each reason. */
  const waitNotes = (current: ChannelPage) => [
    ...new Set(
      (current.waits ?? []).flatMap((wait) => {
        // An agent that this view does not know yet has no name to show.
        const agent = channels.agents().find((item) => item.id === wait.agentId)?.name;
        if (!agent) return [];
        return wait.reason === "agent-busy"
          ? [t("queue.hold.named", { name: agent, channel: wait.channelName })]
          : [t("channel.conversation.waitFull", { name: agent })];
      }),
    ),
  ];
  return (
    <Show when={page()}>
      {(current) => (
        <>
          <Show when={current().channel.room}>{(room) => <RoomNotice room={room()} />}</Show>
          <For each={waitNotes(current())}>
            {(text) => (
              <p class="channel-wait-note" role="status">
                {text}
              </p>
            )}
          </For>
          <ChannelStoppedTasks
            tasks={stoppedChannelTasks(current())}
            members={
              current().channel.room
                ? current().channel.members.filter((member) =>
                    channels.agents().some((agent) => agent.id === member.agentId),
                  )
                : current().channel.members
            }
            name={name}
            onResume={resumeTask}
            onCancel={onCancel()}
          />
          <Show when={!current().channel.archived && !current().channel.room && !current().channel.members.length}>
            <p>{t("channel.conversation.noMembers")}</p>
          </Show>
        </>
      )}
    </Show>
  );
}

/** The one quiet line of a shared room that says why bots or messages wait. */
function RoomNotice(props: { room: SharedRoomView }) {
  const channels = useChannels();
  const { t } = useText();
  const text = () => {
    if (props.room.connection === "offline") return t("sharedRooms.connectionOffline");
    if (props.room.paused) return t("sharedRooms.paused");
    if (props.room.settings.paused) return t("sharedRooms.botsPaused");
    return undefined;
  };
  return (
    <Show
      when={props.room.connection !== "signed-out"}
      fallback={<ChannelBridgeSignIn serverId={channels.bridgeServer()?.id} inline />}
    >
      <Show when={text()}>
        {(line) => (
          <p class="channel-wait-note" role="status">
            {line()}
          </p>
        )}
      </Show>
    </Show>
  );
}

/**
 * The channel settings in the settings pane of the view. Memories and routines live here rather than
 * in `ChannelEditor`, because each of their pages covers the whole pane: its own header replaces the
 * pane header, as in the agent settings.
 */
export function ChannelSettingsPane(
  props: ConversationChannelSettingsPaneProps & { channelId: string; routines: ChannelRoutineHost },
) {
  const channels = useChannels();
  const { t } = useText();
  const runtime = () => channels.port();
  const [panelWidth, setPanelWidth] = createSidePanelWidth();
  createEffect(panelWidth, (width) => {
    props.onWidthChange(width);
  });
  // An archived channel takes no edit, so its settings close.
  const page = useOpenChannel(props.channelId);
  createEffect(
    () => page()?.channel.archived === true,
    (archived) => {
      if (archived) props.onClose();
    },
  );
  const [panel, setPanel] = createStore({
    memories: { open: false, count: 0 },
    routines: { open: false, count: 0 },
  });
  const channelName = createMemo(() => page()?.channel.name ?? "");
  // Memoised on the name alone: a port rebuilt on every revision would drop and remake its event
  // subscription each time a message arrives.
  const memoriesPort = createMemo(() => channelMemoriesPort(props.channelId, channelName(), runtime().agent));
  const routinesPort = createMemo(() => {
    const legacy = channelRoutinesPort(
      props.channelId,
      runtime().agent,
      props.routines.localHost(),
      props.routines.onceSchedule(),
    );
    const serverId = props.routines.eventsServerId();
    const eventApi =
      runtime().eventRoutines ??
      (serverId
        ? desktopEventRoutinesApi(
            serverId,
            props.routines.routineRecovery(),
            props.routines.webhookTests(),
            props.routines.webhookSenderSecret(),
          )
        : undefined);
    return eventApi ? eventRoutinesPort({ kind: "channel", id: props.channelId }, eventApi, legacy) : legacy;
  });
  // The settings rows show both counts before either view opens, so the pane loads them and follows
  // the events that those views follow.
  createEffect(memoriesPort, (port) => {
    const load = () => {
      void port.list().then((entries) => {
        setPanel((state) => {
          state.memories.count = entries.length;
        });
      });
    };
    load();
    return port.subscribe(load);
  });
  createEffect(routinesPort, (port) => {
    const load = () => {
      void port.list().then((entries) => {
        setPanel((state) => {
          state.routines.count = entries.length;
        });
      });
    };
    load();
    return port.subscribe(load);
  });
  return (
    <SettingsPanel
      onResizeEnd={saveSidePanelWidth}
      preferredWidth={readSidePanelWidth}
      id="channel-side-panel"
      label={t("channel.panel.label")}
      width={panelWidth()}
      maxWidth={props.maxWidth}
      onResize={setPanelWidth}
    >
      <Show when={!panel.routines.open && !panel.memories.open}>
        <SettingsPanelHeader
          title={t(page()?.channel.room ? "sharedRooms.settings" : "channel.settings.title")}
          onClose={props.onClose}
          closeLabel={t("channel.panel.close")}
        />
        <SettingsPanelContent>
          <ChannelEditor
            memoryCount={panel.memories.count}
            routineCount={panel.routines.count}
            onOpenMemories={() =>
              setPanel((state) => {
                state.memories.open = true;
              })
            }
            onOpenRoutines={() =>
              setPanel((state) => {
                state.routines.open = true;
              })
            }
          />
        </SettingsPanelContent>
      </Show>
      <AgentMemoriesSettings
        port={memoriesPort()}
        open={panel.memories.open}
        onBack={() =>
          setPanel((state) => {
            state.memories.open = false;
          })
        }
        onClose={props.onClose}
        onCountChange={(count) =>
          setPanel((state) => {
            state.memories.count = count;
          })
        }
      />
      <Show when={panel.routines.open}>
        <AgentRoutinesSettings
          port={routinesPort()}
          onCountChange={(count) =>
            setPanel((state) => {
              state.routines.count = count;
            })
          }
          onBack={() =>
            setPanel((state) => {
              state.routines.open = false;
            })
          }
          onClose={props.onClose}
        />
      </Show>
    </SettingsPanel>
  );
}
