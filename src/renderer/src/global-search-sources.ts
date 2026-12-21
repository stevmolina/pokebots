import { BookMarked, Bot, CalendarClock, Hash, Server, Sparkles, Store, UsersRound } from "@pokebots/ui";
import type {
  GlobalSearchAction,
  GlobalSearchFile,
  GlobalSearchPage,
  GlobalSearchRoutine,
} from "@pokebots/ui/components/GlobalSearch";
import { accountMenuPageActions } from "@pokebots/ui/features/sidebar/account-menu-pages";
import { useText } from "@pokebots/ui/text";
import { createEffect, createMemo, createSignal, untrack } from "solid-js";
import { formatMessageTime } from "./app-message-projection";
import { appPort } from "./app-port";
import { useAgents } from "./features/agents/agents-context";
import { useChannels } from "./features/channels/channels-context";
import { globalSearchChannels } from "./features/channels/global-search-channels";
import {
  activeServerHasProviderSettings,
  serverCanAdminister,
  serverHasAgentDefaults,
  serverSupportsCapability,
} from "./features/servers/server-capabilities";
import { useServerSettings } from "./features/servers/server-settings";
import { useServers } from "./features/servers/servers-context";
import { useSettings } from "./features/settings/settings-context";
import { navItems, settingsTabShown } from "./features/settings/settings-tabs";
import { useUsage } from "./features/usage/usage-context";
import { useWorkspaceSidebarPages } from "./features/window/workspace-sidebar-pages";
import { useNavigation } from "./navigation";
import { usePlatform } from "./platform";

const FILE_SEARCH_LIMIT = 50;

/**
 * What global search finds besides agents and messages: channels, routines, files, commands, the
 * pages of the account menu and settings pages. Routines load each time the search opens, as no store keeps every agent's list.
 * A joined server shows the Files filter only while its host serves `conversation-file-search-v1`.
 */
export function useGlobalSearchSources(open: () => boolean) {
  const { t } = useText();
  const platform = usePlatform();
  const channels = useChannels();
  const { agentList, agentSetupOpen, creatingAgent, openAgentSetup, setSettingsRequest } = useAgents();
  const { selectAgent, globalSearchOpener } = useNavigation();
  const { activeServer } = useServers();
  const { openServerSettings } = useServerSettings();
  const { openAppSettings, setSkillsMarketplaceOpen } = useSettings();
  const { openSchedule } = useUsage();
  const sidebarPages = useWorkspaceSidebarPages();
  const [routines, setRoutines] = createSignal<GlobalSearchRoutine[]>([]);
  const [routinesLoading, setRoutinesLoading] = createSignal(false);
  let routineRequest = 0;

  const filesSearchable = () => {
    const server = activeServer();
    return server?.kind === "local" || serverSupportsCapability(server, "conversation-file-search-v1");
  };

  // Lazy: the overlay reads these only while the search is open.
  const searchChannels = createMemo(
    () => (channels.supported() ? globalSearchChannels(channels.state.channels) : undefined),
    { lazy: true },
  );

  // Key on server + agent IDs so activity/turn `agents-changed` ticks while search is open do not
  // fire another N-agent `listRoutines` burst. Cap concurrency to avoid saturating WebRTC.
  const ROUTINE_CACHE_TTL_MS = 30_000;
  const ROUTINE_FETCH_CONCURRENCY = 4;
  let cachedRoutineKey: string | null = null;
  let cachedRoutineAt = 0;
  const openAgentIdsKey = createMemo(() =>
    open()
      ? `${activeServer()?.id ?? "local"}\0${agentList()
          .map((agent) => agent.id)
          .join("\0")}`
      : null,
  );

  createEffect(
    () => openAgentIdsKey(),
    (key) => {
      const request = ++routineRequest;
      if (!key) {
        setRoutinesLoading(false);
        return;
      }
      if (cachedRoutineKey === key && Date.now() - cachedRoutineAt < ROUTINE_CACHE_TTL_MS) {
        setRoutinesLoading(false);
        return;
      }
      const agents = untrack(agentList);
      setRoutinesLoading(true);
      const names = new Map(agents.map((agent) => [agent.id, agent.name]));
      const results: GlobalSearchRoutine[] = [];
      let index = 0;
      const runWorker = async (): Promise<void> => {
        while (index < agents.length) {
          if (request !== routineRequest) return;
          const agent = agents[index++];
          if (!agent) continue;
          const list = await appPort()
            .agent.listRoutines(agent.id)
            .catch(() => []);
          for (const routine of list) {
            results.push({
              id: routine.id,
              name: routine.name,
              agentId: routine.agentId,
              detail: names.get(routine.agentId) ?? "",
            });
          }
        }
      };
      const workerCount = Math.min(ROUTINE_FETCH_CONCURRENCY, agents.length);
      void Promise.all(Array.from({ length: workerCount }, () => runWorker())).then(() => {
        if (request !== routineRequest) return;
        cachedRoutineKey = key;
        cachedRoutineAt = Date.now();
        setRoutines(() => results);
        setRoutinesLoading(false);
      });
    },
  );

  async function searchFiles(query: string, cursor?: string): Promise<GlobalSearchPage<GlobalSearchFile>> {
    const page = await appPort().agent.searchConversationFiles({
      query,
      ...(cursor === undefined ? {} : { cursor }),
      limit: FILE_SEARCH_LIMIT,
    });
    return {
      results: page.results.map((result) => ({
        id: result.attachment.id,
        name: result.attachment.name,
        agentId: result.agentId,
        messageId: result.messageId,
        time: formatMessageTime(result.createdAt),
      })),
      nextCursor: page.nextCursor,
    };
  }

  function selectRoutine(routine: GlobalSearchRoutine): void {
    const agentId = routine.agentId;
    // As in `editAgent`: the agent cannot change while a new agent is being created.
    if (!agentId || (agentSetupOpen() && creatingAgent())) return;
    selectAgent(agentId);
    setSettingsRequest({ agentId, nonce: Date.now(), routine: { routineId: routine.id, name: routine.name } });
  }

  const actions = createMemo<GlobalSearchAction[]>(
    () => {
      const server = activeServer();
      const settingsWindow = { platform: platform.appInfo()?.platform, chatWindow: platform.chatWindow !== null };
      const list: GlobalSearchAction[] = [
        {
          id: "new-agent",
          label: t("sidebar.new.agent"),
          group: "actions",
          icon: Bot,
          run: () => {
            channels.close();
            openAgentSetup();
          },
        },
      ];
      if (channels.supported()) {
        list.push({
          id: "new-channel",
          label: t("sidebar.new.channel"),
          group: "actions",
          icon: Hash,
          run: channels.create,
        });
      }
      list.push({
        id: "marketplace",
        label: t("sidebar.topbar.openMarketplace"),
        group: "actions",
        icon: Store,
        run: () => setSkillsMarketplaceOpen(true),
      });
      if (server) {
        list.push({
          id: "schedule",
          label: t("routine.calendar.open"),
          group: "actions",
          icon: CalendarClock,
          run: () => openSchedule(server.id, globalSearchOpener()),
        });
      }
      // Each page of the account menu. Schedule, Marketplace and Providers are listed above and below. A
      // separate chat window has no pages.
      if (!platform.chatWindow) {
        list.push(
          ...accountMenuPageActions(sidebarPages(), t, {
            skip: ["schedule", "marketplace", "providers"],
            opener: globalSearchOpener,
          }),
        );
      }
      for (const item of navItems) {
        // Hosted servers shows only for an account with hosting, which the dialog checks when it opens.
        if (!settingsTabShown(item.value, settingsWindow)) continue;
        list.push({
          id: `settings:${item.value}`,
          label: t(item.titleKey),
          detail: t("conversation.globalSearch.appSettings"),
          group: "settings",
          icon: item.icon,
          run: () => openAppSettings(globalSearchOpener(), item.value),
        });
      }
      if (server) {
        list.push(
          {
            id: "server:general",
            label: t("server.settings.generalTitle"),
            detail: server.name,
            group: "settings",
            icon: Server,
            run: () => openServerSettings(server.id, globalSearchOpener(), "general"),
          },
          {
            id: "server:members",
            label: t("server.settings.membersTitle"),
            detail: server.name,
            group: "settings",
            icon: UsersRound,
            run: () => openServerSettings(server.id, globalSearchOpener(), "members"),
          },
        );
        // Memory shows the row only to an admin of a host that can set it, and only while it is online.
        if (
          serverCanAdminister(server, "agent-memory-limit-v1") &&
          (server.kind === "local" || server.state === "online")
        ) {
          list.push({
            id: "server:memory-limit",
            label: t("server.settings.memoryLimit"),
            detail: server.name,
            group: "settings",
            icon: BookMarked,
            run: () => openServerSettings(server.id, globalSearchOpener(), "memory"),
          });
        }
        if (serverCanAdminister(server, "memory-review-v1") && (server.kind === "local" || server.state === "online")) {
          list.push({
            id: "server:memory-review",
            label: t("server.settings.memoryReview"),
            detail: server.name,
            group: "settings",
            icon: BookMarked,
            run: () => openServerSettings(server.id, globalSearchOpener(), "memory"),
          });
        }
        if (
          serverCanAdminister(server, "skill-learning-v1") &&
          (server.kind === "local" || server.state === "online")
        ) {
          list.push({
            id: "server:skill-learning",
            label: t("server.settings.skillLearning"),
            detail: server.name,
            group: "settings",
            icon: BookMarked,
            run: () => openServerSettings(server.id, globalSearchOpener(), "memory"),
          });
        }
        if (serverHasAgentDefaults(server)) {
          list.push({
            id: "server:agents",
            label: t("server.settings.agentDefaultsTitle"),
            detail: server.name,
            group: "settings",
            icon: Bot,
            run: () => openServerSettings(server.id, globalSearchOpener(), "agents"),
          });
        }
        if (activeServerHasProviderSettings(server)) {
          list.push({
            id: "server:providers",
            label: t("server.settings.providersTitle"),
            detail: server.name,
            group: "settings",
            icon: Sparkles,
            run: () => openServerSettings(server.id, globalSearchOpener(), "providers"),
          });
        }
      }
      return list;
    },
    { lazy: true },
  );

  return {
    channels: searchChannels,
    routines,
    routinesLoading,
    actions,
    searchFiles: () => (filesSearchable() ? searchFiles : undefined),
    openChannel: (channelId: string) => void channels.open(channelId),
    selectRoutine,
  };
}
