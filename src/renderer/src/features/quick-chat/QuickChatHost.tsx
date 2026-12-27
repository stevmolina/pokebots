import { INPUT_LIMITS } from "@pokebots/contracts/input-limits";
import type { AgentDockSeatRef, QuickChatPresentation, QuickChatVisibility } from "@pokebots/contracts/ipc";
import type { AgentDockChatModel } from "@pokebots/ui/features/agent-dock/AgentDockChatLog";
import { sidebarAgentOrder } from "@pokebots/ui/features/sidebar/sidebar-agent-order";
import { createEffect, createMemo, createSignal, onCleanup, onSettled, Show, untrack } from "solid-js";
import { appPort } from "../../app-port";
import { useNavigation } from "../../navigation";
import { createPresentationPublisher, dockAgent, openChats } from "../agent-dock/agent-dock-publish";
import { createServerDock, performDockAnswer } from "../agent-dock/agent-dock-server";
import { useAgents } from "../agents/agents-context";
import { useServers } from "../servers/servers-context";
import { useSettings } from "../settings/settings-context";
import { useSidebar } from "../sidebar/sidebar-context";
import { readQuickChatAgent, saveQuickChatAgent } from "./quick-chat-agent";
import { quickChatPort } from "./quick-chat-port";
import { createQuickChatSettings } from "./quick-chat-settings";

/**
 * The part of Quick Chat in the main window's renderer, which owns the conversations: it publishes the
 * chat of the last used agent, and does the actions that the Quick Chat window sends back. It has no
 * element on screen, and does nothing while the feature is off.
 */
export function QuickChatHost() {
  const { activeServerId } = useServers();
  const settings = createQuickChatSettings();
  const [shown, setShown] = createSignal<QuickChatVisibility>("closed");
  onSettled(() => quickChatPort().onShown(setShown));
  const on = createMemo(() => {
    const current = settings();
    return current?.supported === true && current.preference.enabled;
  });

  /* The bar shows no chat while no server is active, and after a sign-out, which removes this component.
     Main drops the chat itself when the feature goes off. */
  const publishNothing = () =>
    void quickChatPort()
      .publishPresentation(null)
      .catch(() => undefined);
  createEffect(
    () => on() && !activeServerId(),
    (empty) => {
      if (empty) publishNothing();
    },
  );
  onCleanup(publishNothing);

  return (
    <Show when={on() ? activeServerId() : null} keyed>
      {(serverId) => <ServerQuickChat serverId={serverId} shown={shown()} />}
    </Show>
  );
}

function ServerQuickChat(props: { serverId: string; shown: QuickChatVisibility }) {
  const { activeAgentId, agentList, userHiddenAgentIds } = useAgents();
  const { sidebarLayout, pinnedSidebarItems } = useSidebar();
  const { selectAgent } = useNavigation();
  const { openAppSettings } = useSettings();
  // The agent dock keeps its own open chat, so the two can show different agents.
  const dock = createServerDock(props.serverId, {
    readWhenHidden: true,
    // One row shows no message, so nothing in it is read yet.
    chatOnly: { shows: () => props.shown === "chat" },
  });
  const [lastUsed, setLastUsed] = createSignal(untrack(() => readQuickChatAgent(props.serverId)));

  /** The agents to choose from, in sidebar order. */
  const agents = createMemo(() =>
    sidebarAgentOrder(agentList(), {
      layout: sidebarLayout(),
      pinnedItems: pinnedSidebarItems(),
      hiddenAgentIds: userHiddenAgentIds(),
    }),
  );
  const agentId = createMemo((): string | null => {
    const offered = (id: string | null | undefined) => (id && agents().some((agent) => agent.id === id) ? id : null);
    return offered(lastUsed()) ?? offered(activeAgentId()) ?? agents()[0]?.id ?? null;
  });
  createEffect(agentId, (id) => dock.openChat(id ? { kind: "agent", id } : null));

  /* A closed bar gets no messages, so a streamed answer costs nothing. It gets the requests of the agent,
     because they decide whether the bar opens as a chat. */
  const closed = createMemo(() => props.shown === "closed");
  const chatOf = (seat: AgentDockSeatRef): AgentDockChatModel =>
    closed() ? { ...dock.status(seat), messages: [] } : dock.chat(seat);
  const buildPresentation = (): QuickChatPresentation => ({
    serverId: props.serverId,
    agents: agents().slice(0, INPUT_LIMITS.agents).map(dockAgent),
    agentId: agentId(),
    chat: openChats(dock.openSeat(), chatOf, (seat) => (closed() ? [] : dock.agentMessages(seat.id)))[0] ?? null,
  });
  const publisher = createPresentationPublisher(buildPresentation, (value) =>
    quickChatPort().publishPresentation(value),
  );
  createEffect(
    () => {
      const seat = dock.openSeat();
      return [props.serverId, agents(), agentId(), seat, seat ? chatOf(seat) : null] as const;
    },
    () => publisher.schedule(),
  );

  onSettled(() =>
    quickChatPort().onAction((action) => {
      if (action.type === "open-link") {
        void appPort().openUrl(action.url);
        return;
      }
      if (action.type === "open-settings") {
        openAppSettings(null, "quick-chat");
        return;
      }
      if (!("serverId" in action) || action.serverId !== props.serverId) return;
      switch (action.type) {
        case "select-agent":
          saveQuickChatAgent(props.serverId, action.agentId);
          setLastUsed(action.agentId);
          return;
        case "open-agent":
          selectAgent(action.agentId, dock.mainTabOf(action.agentId));
          return;
        // Main sends the message itself.
        case "send":
          return;
        default:
          performDockAnswer(dock, action);
      }
    }),
  );

  return null;
}
