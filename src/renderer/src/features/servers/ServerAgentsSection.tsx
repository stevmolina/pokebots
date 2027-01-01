import {
  type AgentDefaultChoice,
  type AgentDefaultSetting,
  type AgentDefaultsAgentValues,
  type AgentDefaultsOverview,
  agentDefaultChoiceValues,
  type PokebotsDesktopApi,
  type UpdateAgentDefaultsInput,
} from "@pokebots/contracts/ipc";
import { BRAIN_CONTEXT_CAPABILITY } from "@pokebots/contracts/team-protocol/brain-context-v1";
import { HOME_AGENT_RULES_CAPABILITY } from "@pokebots/contracts/team-protocol/home-agent-rules-v1";
import { ROOMS_LISTENING_CAPABILITY } from "@pokebots/contracts/team-protocol/rooms-listening-v1";
import { THREAD_AUTO_ARCHIVE_CAPABILITY } from "@pokebots/contracts/team-protocol/thread-auto-archive-v1";
import { Alert, AlertContent, AlertDescription, ItemGroup, SettingsSection } from "@pokebots/ui";
import type { RoleAgent } from "@pokebots/ui/features/servers/ServerRoles";
import {
  type AgentDefaultsAgent,
  agentDefaultSettingTitle,
  SettingsAgentsTab,
} from "@pokebots/ui/features/settings/SettingsAgentsTab";
import { currentText, useText } from "@pokebots/ui/text";
import type { JSX } from "@solidjs/web";
import { createEffect, createStore, onSettled, Show, untrack } from "solid-js";
import { actionToast } from "../../action-toast";
import { ServerBrainContextSetting } from "./ServerBrainContextSetting";
import { ServerHomeAgentRulesSetting } from "./ServerHomeAgentRulesSetting";
import { ServerRoomsListeningSetting } from "./ServerRoomsListeningSetting";
import { ServerThreadAutoArchiveSetting } from "./ServerThreadAutoArchiveSetting";
import { ServerTimezoneSetting } from "./ServerTimezoneSetting";
import { ServerTurnLimitsSetting } from "./ServerTurnLimitsSetting";
import { serverCanAdminister, serverHasAgentDefaults, serverSupportsCapability } from "./server-capabilities";
import type { ServerSettingsSectionHost } from "./server-settings-section";

/** The agent default calls of one server's host. The desktop reaches them through main. */
export type HostAgentDefaultsCalls = Pick<
  PokebotsDesktopApi["agent"],
  "getAgentDefaultsOverview" | "updateAgentDefaultsOverview" | "setAgentDefaultChoice"
>;

export interface ServerAgentDefaultsOptions {
  /** The calls of a client with no `window.pokebots`, such as the web client. */
  calls?: HostAgentDefaultsCalls;
  /** The agents of this dialog's server, for their names and faces. */
  listAgents: () => Promise<readonly RoleAgent[]>;
  /**
   * Calls `listener` with the server id on each `agents-changed` event of a host, for a client with no
   * `window.pokebots`. Returns the unsubscribe function.
   */
  onAgentsChanged?: (listener: (serverId: string) => void) => () => void;
}

interface AgentsState {
  /** The host answer, or null before it loads. */
  overview: AgentDefaultsOverview | null;
  /** The agents of the server, for their names and faces. */
  profiles: readonly RoleAgent[];
  loadFailed: boolean;
  setting: AgentDefaultSetting | null;
}

export interface ServerAgentsSection {
  /**
   * True when this account changes the agent defaults, the timezone or the thread limits of this server:
   * the Agent defaults section shows then.
   */
  available: () => boolean;
  Panel: () => JSX.Element;
  /** The setting page, for the dialog header `Agents › Local scripts`. */
  crumb: () => { title: string; back: () => void } | null;
  resetForServer(): void;
}

/** The own values of one agent as the Agents tab reads them. Null (follow the default) becomes absent. */
function ownValues(values: AgentDefaultsAgentValues): Omit<AgentDefaultsAgent, keyof RoleAgent> {
  return {
    ...(values.allowAutomation === null ? {} : { allowAutomation: values.allowAutomation }),
    ...(values.allowNewChat === null ? {} : { allowNewChat: values.allowNewChat }),
    ...(values.quickAcknowledgement === null ? {} : { quickAcknowledgement: values.quickAcknowledgement }),
    ...(values.busyMessageMode === null ? {} : { busyMessageMode: values.busyMessageMode }),
  };
}

function showSaveFailure(error: unknown): void {
  const { t, errorMessage } = currentText();
  actionToast.error(errorMessage(error, t("agent.error.settingsFailed")), {
    id: "server-settings-agent-defaults-save-failed",
    report: { operation: "settings", source: "action", cause_code: "unknown" },
  });
}

/**
 * Server Settings > Agent defaults: the timezone and thread limits of the host (`host-timezone-v1`,
 * `host-turn-limits-v1`), and the agent defaults of this computer or of a joined server
 * (`agent-defaults-v1`) with each agent's own value. An owner or admin of a joined server changes them.
 * Each part shows only when the host has its capability, so an older host shows the parts it supports.
 */
export function createServerAgentsSection(
  host: ServerSettingsSectionHost,
  visible: () => boolean,
): ServerAgentsSection {
  const { t } = useText();
  const { props, local, actionsAvailable, busy, run } = host;
  const calls = (): HostAgentDefaultsCalls => props.agentDefaults?.calls ?? window.pokebots.agent;
  const [state, setState] = createStore<AgentsState>({
    overview: null,
    profiles: [],
    loadFailed: false,
    setting: null,
  });
  /** Bumped for each read, so an answer for an earlier server or read is dropped. */
  let generation = 0;
  /** Bumped for each change, so only the answer of the last change is applied. */
  let writeGeneration = 0;
  /** The changes in flight. A read that ends during a change can be older than the change, so it is dropped. */
  let writes = 0;
  /** A change failed while another was in flight: read again when the last one ends. */
  let reloadAfterWrites = false;

  const defaultsAvailable = () => Boolean(props.agentDefaults) && serverHasAgentDefaults(props.server);
  const timezone = () =>
    serverCanAdminister(props.server, "host-timezone-v1") && actionsAvailable() ? props.hostTimezone : undefined;
  const turnLimits = () =>
    serverCanAdminister(props.server, "host-turn-limits-v1") && actionsAvailable() ? props.hostTurnLimits : undefined;
  const homeRules = () => {
    const server = props.server;
    if (!props.homeAgentRules || !actionsAvailable()) return undefined;
    if (local() || (server.role === "owner" && serverSupportsCapability(server, HOME_AGENT_RULES_CAPABILITY)))
      return server.id;
    return undefined;
  };
  const brainContext = () =>
    (local() || serverCanAdminister(props.server, BRAIN_CONTEXT_CAPABILITY)) && actionsAvailable() && props.brainContext
      ? props.server.id
      : undefined;
  const roomsListening = () =>
    (local() || serverCanAdminister(props.server, ROOMS_LISTENING_CAPABILITY)) &&
    actionsAvailable() &&
    props.roomsListening
      ? props.server.id
      : undefined;
  const threadArchive = () =>
    serverCanAdminister(props.server, THREAD_AUTO_ARCHIVE_CAPABILITY) && actionsAvailable()
      ? props.threadAutoArchive
      : undefined;
  const available = () =>
    defaultsAvailable() ||
    Boolean(timezone() || turnLimits() || threadArchive() || homeRules() || brainContext() || roomsListening());

  function load(serverId: string): void {
    const options = props.agentDefaults;
    if (!options) return;
    const current = ++generation;
    Promise.all([calls().getAgentDefaultsOverview(serverId), options.listAgents()]).then(
      ([overview, profiles]) => {
        if (current !== generation || writes > 0) return;
        setState((draft) => {
          draft.overview = overview;
          draft.profiles = [...profiles];
          draft.loadFailed = false;
        });
      },
      () => {
        if (current !== generation) return;
        setState((draft) => {
          draft.loadFailed = true;
        });
      },
    );
  }

  function showList(): void {
    setState((draft) => {
      draft.setting = null;
    });
  }

  const shown = () => props.open && visible() && defaultsAvailable();

  // The host sends `agents-changed` after a change from another device, such as a phone, so the open
  // section reads again.
  onSettled(() => {
    const listener = (serverId: string) => {
      if (serverId === props.server.id && shown()) load(serverId);
    };
    const options = props.agentDefaults;
    if (!options) return;
    if (options.onAgentsChanged) return options.onAgentsChanged(listener);
    return window.pokebots.agent.onScopedEvent(({ serverId, event }) => {
      if (event.type === "agents-changed") listener(serverId);
    });
  });

  // Read again each time the section shows, so changes from another device appear.
  createEffect(
    () => (shown() ? props.server.id : null),
    (serverId) => {
      if (serverId) untrack(() => load(serverId));
      else showList();
    },
  );

  /** The agents of the server that the host lists, with their own values. */
  const agents = (): AgentDefaultsAgent[] => {
    const overview = state.overview;
    if (!overview) return [];
    const values = new Map(overview.agents.map((item) => [item.agentId, item]));
    return state.profiles.flatMap((profile) => {
      const own = values.get(profile.id);
      return own ? [{ ...profile, ...ownValues(own) }] : [];
    });
  };

  /** Sends one change. The answer replaces the overview; a failure shows a toast and reads again. */
  function save(
    serverId: string,
    change: (draft: AgentDefaultsOverview) => void,
    send: () => Promise<AgentDefaultsOverview>,
  ): void {
    const current = ++writeGeneration;
    writes++;
    setState((draft) => {
      if (draft.overview) change(draft.overview);
    });
    send()
      .then(
        (overview) => {
          if (current !== writeGeneration || serverId !== props.server.id) return;
          setState((draft) => {
            draft.overview = overview;
          });
        },
        (error: unknown) => {
          showSaveFailure(error);
          reloadAfterWrites = true;
        },
      )
      .finally(() => {
        writes--;
        // The host has the true values after a failure. A read while other changes run is dropped,
        // so it starts when the last change ends.
        if (writes > 0 || !reloadAfterWrites) return;
        reloadAfterWrites = false;
        if (serverId === props.server.id) load(serverId);
      });
  }

  function updateDefaults(input: UpdateAgentDefaultsInput): void {
    const serverId = props.server.id;
    save(
      serverId,
      (overview) => {
        const { busyMessageMode, ...defaults } = input;
        if (busyMessageMode) overview.busyMessageMode = busyMessageMode;
        Object.assign(overview.defaults, defaults);
      },
      () => calls().updateAgentDefaultsOverview(input, serverId),
    );
  }

  function changeChoice(agentIds: readonly string[], setting: AgentDefaultSetting, choice: AgentDefaultChoice): void {
    const serverId = props.server.id;
    const values = agentDefaultChoiceValues(setting, choice);
    save(
      serverId,
      (overview) => {
        for (const item of overview.agents) if (agentIds.includes(item.agentId)) Object.assign(item, values);
      },
      () => calls().setAgentDefaultChoice({ agentIds: [...agentIds], setting, choice }, serverId),
    );
  }

  /** Where the agents run, for the text of the local script limit. */
  const scope = () => (local() ? "computer" : "server");

  function Panel() {
    return (
      <>
        <Show when={!state.setting && (timezone() || turnLimits() || threadArchive())}>
          <SettingsSection title={t("server.settings.threadsCard")}>
            <ItemGroup class="settings-modal-card">
              <Show when={timezone()}>
                {(options) => (
                  <ServerTimezoneSetting
                    {...options()}
                    serverId={props.server.id}
                    disabled={host.isBusy("timezone")}
                    menuMount={host.menuMount()}
                    run={run}
                  />
                )}
              </Show>
              <Show when={turnLimits()}>
                {(options) => (
                  <ServerTurnLimitsSetting
                    {...options()}
                    serverId={props.server.id}
                    disabled={Boolean(busy())}
                    menuMount={host.menuMount()}
                    run={run}
                  />
                )}
              </Show>
              <Show when={threadArchive()}>
                {(options) => (
                  <ServerThreadAutoArchiveSetting
                    {...options()}
                    serverId={props.server.id}
                    disabled={Boolean(busy())}
                    menuMount={host.menuMount()}
                    run={run}
                  />
                )}
              </Show>
            </ItemGroup>
          </SettingsSection>
        </Show>
        <Show when={!state.setting && props.open && visible() && homeRules()} keyed>
          {(serverId) => (
            <Show when={props.homeAgentRules}>
              {(calls) => <ServerHomeAgentRulesSetting calls={calls()} serverId={serverId} />}
            </Show>
          )}
        </Show>
        <Show when={!state.setting && props.open && visible() && brainContext()} keyed>
          {(serverId) => (
            <Show when={props.brainContext}>
              {(calls) => <ServerBrainContextSetting calls={calls()} serverId={serverId} />}
            </Show>
          )}
        </Show>
        <Show when={!state.setting && props.open && visible() && roomsListening()} keyed>
          {(serverId) => (
            <Show when={props.roomsListening}>
              {(calls) => <ServerRoomsListeningSetting calls={calls()} serverId={serverId} />}
            </Show>
          )}
        </Show>
        <Show when={defaultsAvailable()}>
          <AgentDefaults />
        </Show>
      </>
    );
  }

  function AgentDefaults() {
    return (
      <Show
        when={state.overview}
        fallback={
          <Show when={state.loadFailed}>
            <Alert tone="danger" role="alert">
              <AlertContent>
                <AlertDescription>{t("settings.agentDefaults.loadFailed")}</AlertDescription>
              </AlertContent>
            </Alert>
          </Show>
        }
      >
        {(overview) => (
          <SettingsAgentsTab
            scope={scope()}
            agents={agents()}
            loadFailed={state.loadFailed}
            defaults={overview().defaults}
            steer={overview().busyMessageMode === "steer"}
            setting={state.setting}
            menuMount={host.menuMount()}
            onOpen={(setting) =>
              setState((draft) => {
                draft.setting = setting;
              })
            }
            onDefaultChange={(setting, on) =>
              updateDefaults(
                setting === "busyMessageMode" ? { busyMessageMode: on ? "steer" : "queue" } : { [setting]: on },
              )
            }
            onPlanStartChange={(planStartAfterMs) => updateDefaults({ planStartAfterMs })}
            onAutomationLimitChange={(automationRunsPerHour) => updateDefaults({ automationRunsPerHour })}
            onCommitCoAuthorChange={(commitCoAuthor) => updateDefaults({ commitCoAuthor })}
            onChoiceChange={changeChoice}
          />
        )}
      </Show>
    );
  }

  return {
    available,
    Panel,
    crumb() {
      const setting = state.setting;
      if (!setting) return null;
      return { title: t(agentDefaultSettingTitle(setting)), back: showList };
    },
    resetForServer() {
      generation++;
      writeGeneration++;
      setState((draft) => {
        draft.overview = null;
        draft.profiles = [];
        draft.loadFailed = false;
        draft.setting = null;
      });
    },
  };
}
