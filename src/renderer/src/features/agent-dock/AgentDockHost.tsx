import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import {
  AGENT_DOCK_LIMITS,
  type AgentDockChannel,
  type AgentDockPresentation,
  type AgentDockSeat,
  type AgentDockSeatState,
} from "@pokebots/contracts/ipc";
import {
  AgentDock,
  type AgentDockChatAnswers,
  type AgentDockChannel as AgentDockUiChannel,
} from "@pokebots/ui/features/agent-dock/AgentDock";
import type { SidebarAgentState } from "@pokebots/ui/features/sidebar/sidebar-types";
import { createEffect, Match, onCleanup, onSettled, Show, Switch } from "solid-js";
import { appPort } from "../../app-port";
import { useNavigation } from "../../navigation";
import { usePlatform } from "../../platform";
import { useChannels } from "../channels/channels-context";
import { useConversation } from "../conversation/conversation-context";
import { useServers } from "../servers/servers-context";
import { useSettings } from "../settings/settings-context";
import { agentDockPort } from "./agent-dock-port";
import {
  type AgentDockPlacement,
  saveAgentDockOffset,
  setAgentDockPreference,
  useAgentDockPreference,
} from "./agent-dock-preference";
import { createPresentationPublisher, dockAgent, openChats } from "./agent-dock-publish";
import { createServerDock } from "./agent-dock-server";
import { createAgentDockVoice } from "./agent-dock-voice";

/**
 * Where this window shows the dock. Null hides the dock: the user turned it off, the platform is not
 * known yet, or it has no dock. On Linux with Wayland windows, the dock above other apps waits for a
 * start on XWayland, and shows in the window until then.
 */
export function useAgentDockPlacement(): () => AgentDockPlacement | null {
  const platform = usePlatform();
  const preference = useAgentDockPreference();
  return () => {
    const info = platform.appInfo();
    if (!info || !preference().shown) return null;
    const placement = preference().placement;
    return placement === "screen" && info.aboveAppsSupport ? "window" : placement;
  };
}

/**
 * The agent dock of the active server, on macOS, Windows and Linux. Each server has its own dock. By default the dock
 * is a window of its own at the right edge of the screen, above the other apps; this renderer publishes
 * what it shows. The user can keep it in the main window instead.
 */
export function AgentDockHost() {
  const { activeServerId } = useServers();
  const placement = useAgentDockPlacement();
  const platform = usePlatform();
  const preference = useAgentDockPreference();

  /* Linux: a dock that is off or in the window does not need XWayland, so the next start on a Wayland
     session uses Wayland again. A dock that the user turns on again on XWayland keeps it; a dock that
     was on at start does not, so a start on XWayland for another reason stays a single start. On
     Wayland, only the restart in the settings turns it on. */
  let wasOn: boolean | undefined;
  createEffect(
    () => {
      const info = platform.appInfo();
      if (info?.platform !== "linux") return undefined;
      return {
        on: preference().shown && preference().placement === "screen",
        onWayland: info.aboveAppsSupport !== undefined,
      };
    },
    (state) => {
      if (state === undefined) return;
      const turnedOn = state.on && wasOn === false;
      wasOn = state.on;
      if (state.on && (!turnedOn || state.onWayland)) return;
      void agentDockPort()
        .agentDock.setXWayland({ enabled: state.on })
        .catch(() => undefined);
    },
  );

  /* The window hides when no server is active, when the dock is off or in the main window, and when
     this renderer goes away. */
  const hideScreenDock = () =>
    void agentDockPort()
      .agentDock.publishPresentation(null)
      .catch(() => undefined);
  createEffect(
    () => placement() !== "screen" || !activeServerId(),
    (hidden) => {
      if (hidden) hideScreenDock();
    },
  );
  onCleanup(() => {
    if (placement() === "screen") hideScreenDock();
  });

  return (
    <Show when={activeServerId()} keyed>
      {(serverId) => (
        <Switch>
          <Match when={placement() === "screen"}>
            <ScreenAgentDock serverId={serverId} />
          </Match>
          <Match when={placement() === "window"}>
            <WindowAgentDock serverId={serverId} />
          </Match>
        </Switch>
      )}
    </Show>
  );
}

/** The dock inside the main window, when the user does not want it above the other apps. */
function WindowAgentDock(props: { serverId: string }) {
  const { sendMessage } = useConversation();
  const { selectAgent } = useNavigation();
  const channels = useChannels();
  const { openAppSettings } = useSettings();
  const dock = createServerDock(props.serverId, { readWhenHidden: false });
  const voice = createAgentDockVoice(() => props.serverId);
  const answers: AgentDockChatAnswers = {
    approval: (approval, decision) => dock.respondToApproval(approval.agentId, approval.requestId, decision),
    prompt: (prompt, values) => dock.answerPrompt(prompt.agentId, prompt.threadId, prompt.requestId, values),
    takeover: ({ request }, decision) =>
      dock.respondToTakeover(request.agentId, request.threadId, request.requestId, decision),
    // Main sends the secret to the server of the dock, this computer or a joined server.
    secret: (_takeover, input) => agentDockPort().agent.respondToBrowserSecret(input, props.serverId),
    usageLimitSend: (limit, option, remember) => dock.sendOnBackup(limit.agentId, option.key, remember),
    usageLimitWait: (limit) => dock.waitForReset(limit.agentId),
  };

  return (
    <AgentDock
      seats={dock.seats()}
      available={dock.available()}
      availableChannels={dock.availableChannels()}
      chat={dock.chat}
      onOpenChange={dock.openChat}
      onAdd={dock.add}
      onRemove={dock.remove}
      onMove={dock.move}
      onSend={(seat, text) =>
        seat.kind === "channel"
          ? dock.sendToChannel(seat.id, text)
          : sendMessage(text, [], null, { agentId: seat.id, serverId: props.serverId })
      }
      onOpenInMain={(seat) =>
        seat.kind === "channel" ? void channels.open(seat.id) : selectAgent(seat.id, dock.mainTabOf(seat.id))
      }
      onOpenWindow={(agentId) => void appPort().openChatWindow({ serverId: props.serverId, agentId })}
      answers={answers}
      voice={voice}
      agents={dock.agents()}
      onSelectAgent={(agentId) => selectAgent(agentId)}
      onOpenLink={(url) => void appPort().openUrl(url)}
      onOpenSettings={() => openAppSettings(null, "agent-dock")}
      onHide={() => setAgentDockPreference({ shown: false })}
      results={dock.results()}
    />
  );
}

/**
 * Publishes the dock to its window at the screen edge and does the actions that the window sends back.
 * Main sends the messages typed in the dock, so `send` does not come here.
 */
function ScreenAgentDock(props: { serverId: string }) {
  const { selectAgent } = useNavigation();
  const channels = useChannels();
  const { openAppSettings } = useSettings();
  const preference = useAgentDockPreference();
  const dock = createServerDock(props.serverId, { readWhenHidden: true });

  /* Only the open chat goes to the window: a streamed answer then sends one chat, not every seat's.
     Building and serializing the full presentation runs only when the throttled publish timer fires,
     not on every reactive tick during a streaming burst. */
  const buildPresentation = (): AgentDockPresentation => {
    const currentPreference = preference();
    return {
      serverId: props.serverId,
      display: { ...currentPreference.display },
      edge: currentPreference.edge,
      autoHide: currentPreference.autoHide,
      edgeStrip: currentPreference.edgeStrip,
      peekOnAttention: currentPreference.peekOnAttention,
      sizePercent: currentPreference.sizePercent,
      offsets: currentPreference.offsets.map((item) => ({ ...item })),
      seats: dock
        .seats()
        .slice(0, AGENT_DOCK_LIMITS.seats)
        .map(
          (seat): AgentDockSeat =>
            seat.kind === "agent"
              ? {
                  kind: "agent",
                  agent: dockAgent(seat.agent),
                  mood: seat.mood,
                  state: dockSeatState(seat.state),
                  temporary: seat.temporary === true,
                }
              : {
                  kind: "channel",
                  channel: plainChannel(seat.channel),
                  state: dockSeatState(seat.state),
                  temporary: seat.temporary === true,
                },
        ),
      available: dock.available().slice(0, INPUT_LIMITS.agents).map(dockAgent),
      availableChannels: dock.availableChannels().slice(0, AGENT_DOCK_LIMITS.channels).map(plainChannel),
      agents: dock.agents().slice(0, INPUT_LIMITS.agents).map(dockAgent),
      chats: openChats(dock.openSeat(), dock.chat, (seat) =>
        seat.kind === "channel" ? dock.channelMessages() : dock.agentMessages(seat.id),
      ),
      results: dock.results(),
    };
  };

  const publisher = createPresentationPublisher(buildPresentation, (value) =>
    agentDockPort().agentDock.publishPresentation(value),
  );
  createEffect(
    () => {
      const seat = dock.openSeat();
      return [
        props.serverId,
        preference(),
        dock.seats(),
        dock.available(),
        dock.availableChannels(),
        dock.agents(),
        seat,
        seat ? dock.chat(seat) : null,
        seat?.kind === "channel" ? dock.channelMessages() : null,
        dock.results(),
      ] as const;
    },
    () => publisher.schedule(),
  );

  onSettled(() => {
    const unsubscribe = agentDockPort().agentDock.onAction((action) => {
      if (action.type === "open-link") {
        void appPort().openUrl(action.url);
        return;
      }
      if (action.type === "open-settings") {
        openAppSettings(null, "agent-dock");
        return;
      }
      if (action.type === "hide") {
        setAgentDockPreference({ shown: false });
        return;
      }
      if (action.serverId !== props.serverId) return;
      switch (action.type) {
        case "open-chat":
          dock.openChat(action.seat);
          return;
        case "add":
          dock.add(action.seat);
          return;
        case "remove":
          dock.remove(action.seat);
          return;
        case "move":
          dock.move(action.seat, action.before);
          return;
        case "open-agent":
          selectAgent(action.agentId, dock.mainTabOf(action.agentId));
          return;
        case "open-channel":
          void channels.open(action.channelId);
          return;
        case "open-window":
          void appPort().openChatWindow({ serverId: action.serverId, agentId: action.agentId });
          return;
        case "respond-approval":
          void dock.respondToApproval(action.agentId, action.requestId, action.decision);
          return;
        case "answer-prompt":
          void dock.answerPrompt(action.agentId, action.threadId, action.requestId, action.answers);
          return;
        case "respond-takeover":
          void dock.respondToTakeover(action.agentId, action.threadId, action.requestId, action.decision);
          return;
        case "usage-limit-send":
          void dock
            .sendOnBackup(action.agentId, action.optionKey, action.remember)
            .catch((error: unknown) => dock.failBackupSend(action.agentId, error));
          return;
        case "usage-limit-wait":
          dock.waitForReset(action.agentId);
          return;
        case "send":
          return;
      }
    });
    // A drag of the dock ended. The position stays for the display, also after a restart.
    const stopMoved = agentDockPort().agentDock.onMoved(saveAgentDockOffset);
    return () => {
      unsubscribe();
      stopMoved();
    };
  });

  return null;
}

/** A plain copy of a channel for the dock window, in the bounds of the presentation. */
function plainChannel(channel: AgentDockUiChannel): AgentDockChannel {
  return {
    id: channel.id,
    name: channel.name.slice(0, INPUT_LIMITS.agentName),
    title: channel.title.slice(0, INPUT_LIMITS.agentTitle),
    members: channel.members.slice(0, INPUT_LIMITS.agents).map((member) => member.agentId),
    icon: channel.icon ? { ...channel.icon } : null,
    imageUrl:
      channel.imageUrl && channel.imageUrl.length <= AGENT_DOCK_LIMITS.channelImageUrl ? channel.imageUrl : null,
  };
}

/** Plain copies: the IPC clone refuses the store proxies that the app state is made of. */
function dockSeatState(state: SidebarAgentState | undefined): AgentDockSeatState | null {
  if (!state) return null;
  const count = (value: number) => Math.min(Math.max(0, Math.floor(value)), AGENT_DOCK_LIMITS.count);
  switch (state.kind) {
    case "waiting":
      return {
        kind: "waiting",
        reason: state.reason,
        detail: state.detail?.slice(0, INPUT_LIMITS.directMessageText) ?? null,
      };
    case "working":
    case "responded":
      return { kind: state.kind };
    case "unread":
      return { kind: "unread", count: count(state.count) };
    case "routine":
      return { kind: "routine", phase: state.phase, count: count(state.count) };
    case "limited":
      return { kind: "limited", resetsAt: state.resetsAt === null ? null : Math.max(0, Math.floor(state.resetsAt)) };
  }
}
