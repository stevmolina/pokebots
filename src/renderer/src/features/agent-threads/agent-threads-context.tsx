import { onCleanup } from "solid-js";
import { usePlatform } from "../../platform";
import { createSimpleContext } from "../../simple-context";
import { useAgentTasks } from "../agent-tasks/agent-tasks-context";
import { useAgents } from "../agents/agents-context";
import { useServers } from "../servers/servers-context";
import { createAgentThreadTabs } from "./agent-thread-tabs";

/** The sessions of the active server's agents on this device: the main session of each agent. */
const AgentThreads = createSimpleContext({
  name: "AgentThreads",
  init: () => {
    const { activeServerId } = useServers();
    const { activeAgentId } = useAgents();
    const tabs = createAgentThreadTabs({
      serverId: activeServerId,
      activeAgentId,
      tasks: useAgentTasks(),
    });
    const { chatWindow } = usePlatform();
    // A separate chat window can already be open, or open after the search window writes the request.
    const requestKey = (serverId: string, agentId: string) => JSON.stringify(["searchDraft", serverId, agentId]);
    if (chatWindow) {
      const key = requestKey(chatWindow.serverId, chatWindow.agentId);
      const consume = () => {
        const requested = window.localStorage.getItem(key);
        if (!requested) return;
        window.localStorage.removeItem(key);
        if (Date.now() - Number(requested) < 30000) tabs.startSearchDraft(chatWindow.agentId);
      };
      const changed = (event: StorageEvent) => {
        if (event.key === key) consume();
      };
      window.addEventListener("storage", changed);
      onCleanup(() => window.removeEventListener("storage", changed));
      consume();
    }
    return {
      ...tabs,
      requestSearchDraft: (agentId: string) => {
        if (chatWindow && chatWindow.agentId !== agentId)
          window.localStorage.setItem(requestKey(chatWindow.serverId, agentId), String(Date.now()));
        else tabs.startSearchDraft(agentId);
      },
    };
  },
});

export const AgentThreadsProvider = AgentThreads.provider;
export const useAgentThreads = AgentThreads.use;
