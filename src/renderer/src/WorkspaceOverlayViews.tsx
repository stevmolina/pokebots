import type { AddedAgent, McpSignInState, ServerSummary } from "@pokebots/contracts/ipc";
import type { MarketplaceListingLink } from "@pokebots/contracts/marketplace-links";
import { INTEGRATION_STATUS_CAPABILITY } from "@pokebots/contracts/team-protocol/integration-status-v1";
import { MAC_APPS_LIMIT_CAPABILITY } from "@pokebots/contracts/team-protocol/mac-apps-limit-v1";
import type { BrowserViewRuntime } from "@pokebots/ui/features/browser/BrowserLiveView";
import { BUILT_IN_IDS, type BuiltInId } from "@pokebots/ui/features/marketplace/marketplace-built-ins";
import type { MarketplaceAppsBlock } from "@pokebots/ui/features/marketplace/marketplace-model";
import type { ComponentProps } from "@solidjs/web";
import { createMemo, Loading, omit, Show } from "solid-js";
import type { AgentTemplateInstallCalls } from "./features/agent-templates/agent-templates-port";
import { ChannelCreateDialog } from "./features/channels/ChannelCreateDialog";
import { ChannelJoinDialog } from "./features/channels/ChannelJoinDialog";
import { useChannels } from "./features/channels/channels-context";
import type { ConnectorRegistry } from "./features/connectors/connector-registry";
import { useConversationController } from "./features/conversation/conversation-controller-context";
import { conversationPort } from "./features/conversation/conversation-port";
import type { ServerStorageOptions } from "./features/files/ServerStoragePanel";
import { canManageStorage, serverHasBackgroundProcesses, serverHasStorage } from "./features/files/storage-usage";
import type { ServerSettingsModalProps } from "./features/servers/ServerSettingsModal";
import type { ServerUpdateOptions } from "./features/servers/ServerUpdatePanel";
import {
  remoteAdminServer,
  remoteUpdateServer,
  serverCanAdminister,
  serverCanManageMcp,
  serverRoleCanAdminister,
  serverSupportsCapability,
} from "./features/servers/server-capabilities";
import type { MarketplaceCalls } from "./features/settings/marketplace-calls";
import type { MarketplaceAgentRow } from "./features/settings/marketplace-controller";
import { SharedRoomDialogs } from "./features/shared-rooms/SharedRoomDialogs";
import {
  AgentTemplateInstall,
  GlobalSearch,
  JoinServerDialog,
  MarketplaceAppConnect,
  MarketplaceModal,
  ServerSettingsModal,
} from "./lazy-views";

/**
 * The overlays that the desktop shell and the web client both raise over the workspace, as views that
 * take props. `WorkspaceOverlays` fills them from the desktop contexts; the web client fills them from
 * its host connection. What an overlay decides from its server - which host installs, which sections
 * show - is decided here once, so the two clients cannot drift apart.
 *
 * They read only the contexts that both clients provide: the conversation controller and channels.
 */

/** Joining a team server from an invite link. */
export function JoinServerOverlay(props: { open: boolean } & ComponentProps<typeof JoinServerDialog>) {
  const dialog = omit(props, "open");
  return (
    <Show when={props.open}>
      <Loading>
        <JoinServerDialog {...dialog} />
      </Loading>
    </Show>
  );
}

/**
 * Skills and marketplace agents, which install into an Agent's workspace on the host. The picker
 * lists the agents of this computer, or of a joined server this account administers; a member
 * browses and installs nothing. A marketplace agent is added to that joined server when its host
 * serves `agent-install-v1`, otherwise to this computer. An agent of a joined server is updated from
 * its listing only when its host serves `agent-update-v1`.
 */
export function MarketplaceOverlay(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  server: ServerSummary | undefined;
  agents: readonly MarketplaceAgentRow[];
  activeAgentId: string;
  /** Whether the client could take another line into a composer, before the controller is asked. */
  composerAvailable: boolean;
  /** Opens an agent's conversation before an example is added to its draft. */
  onOpenAgent: (agentId: string) => void;
  onAgentInstalled: (agent: AddedAgent, serverId?: string) => void | Promise<void>;
  /** The listing a plugin link named. Closing the marketplace forgets it too. */
  pluginSlug?: string | null | undefined;
  /** The person pressed Connect for the connector `pluginSlug` on a chat card. */
  pluginConnect?: boolean | undefined;
  onPluginSlugConsumed: () => void;
  /** The agent or skill a Marketplace link named. Closing the marketplace forgets it too. */
  marketplaceListing?: MarketplaceListingLink | null | undefined;
  onMarketplaceListingConsumed?: (() => void) | undefined;
  /** The connectors of `server`. Each one that this account can connect is an app. */
  connectors?: ConnectorRegistry | undefined;
  /** What the Marketplace calls. Absent: this computer's bridge. */
  calls?: MarketplaceCalls | undefined;
  /** The live view of `server`'s browser. Absent: this computer's bridge. */
  browserRuntime?: BrowserViewRuntime | undefined;
  /**
   * This computer runs macOS; false on another system, absent while it is not known. The web client
   * leaves it out: it cannot ask macOS for anything.
   */
  macOS?: boolean | undefined;
  /**
   * One sentence about the managed runtime that starts a STDIO server, for the computer whose
   * runtimes this window holds. Absent for another host, which starts its servers with its own runtime.
   */
  mcpToolRuntimeNote?: string | null | undefined;
  /** An MCP row of `server` to sign in to: the user pressed Sign in on an agent's card. */
  mcpSignInRequest?: string | null | undefined;
  onMcpSignInRequestHandled?: (() => void) | undefined;
  /** The sign-in state of the MCP rows of a server, after each read, for the agents' cards. */
  onMcpSignIns?: ((serverId: string, states: Readonly<Record<string, McpSignInState>>) => void) | undefined;
  /** The page of each built-in integration on `server`: Brain, Rooms, Cloud computers. */
  builtInPages?: Partial<Record<BuiltInId, () => void>> | undefined;
  /** Opens the Pokebots account sign-in of this computer. Absent for a joined server, whose owner signs in. */
  onBuiltInSignIn?: (() => void) | undefined;
}) {
  const controller = useConversationController();
  /* The built-in integrations of this computer, or of a joined server that reports them. Any member
     reads them; an older host has no status, and the section stays hidden. */
  const integrationStatusServerId = createMemo(() => {
    const server = props.server;
    if (!server) return undefined;
    return server.kind === "local" || serverSupportsCapability(server, INTEGRATION_STATUS_CAPABILITY)
      ? server.id
      : undefined;
  });
  /** A page or the sign-in replaces the Marketplace, so it closes first. */
  const leaveFor = (go: () => void) => () => {
    props.onPluginSlugConsumed();
    props.onMarketplaceListingConsumed?.();
    props.onOpenChange(false);
    go();
  };
  const builtInPages = createMemo(() => {
    const pages = props.builtInPages;
    if (!pages) return undefined;
    const result: Partial<Record<BuiltInId, () => void>> = {};
    for (const id of BUILT_IN_IDS) {
      const go = pages[id];
      if (go) result[id] = leaveFor(go);
    }
    return result;
  });
  const builtInSignIn = createMemo(() => {
    const signIn = props.onBuiltInSignIn;
    return signIn && props.server?.kind === "local" ? leaveFor(signIn) : undefined;
  });
  const access = createMarketplaceServerAccess(props);
  const manage = access.manage;
  /* What both example controls need: a managed agent whose composer is free to take another line. */
  const composerFree = createMemo(
    () =>
      manage() &&
      props.composerAvailable &&
      !controller.submitting() &&
      controller.voicePhase() === "idle" &&
      !controller.editingDeliveryId(),
  );
  /** Adds a marketplace example to an agent's draft, then shows that agent's conversation. */
  const appendExample = (agentId: string, append: (target: { serverId: string; agentId: string }) => void) => {
    const server = props.server;
    if (!serverCanAdminister(server, "skills-admin-v1") || !props.agents.some((agent) => agent.id === agentId)) return;
    props.onOpenAgent(agentId);
    append({ serverId: server.id, agentId });
    props.onOpenChange(false);
  };

  return (
    <Show when={props.open}>
      <Loading>
        <MarketplaceModal
          {...access.props}
          open={true}
          calls={props.calls}
          macOS={props.macOS}
          // This computer, or a joined server that says it is not a Mac (`mac-apps-limit-v1`).
          macAppsUnavailable={
            props.server?.kind === "remote"
              ? serverSupportsCapability(props.server, MAC_APPS_LIMIT_CAPABILITY)
              : props.macOS === false
          }
          connectors={props.connectors}
          githubSkills={manage() && serverCanAdminister(props.server, "github-skills-v1")}
          onOpenChange={(open) => {
            /* The slug is consumed by opening, so closing forgets it: reopening the marketplace by
               hand lands on the catalog rather than on the listing a link once named. */
            if (!open) {
              props.onPluginSlugConsumed();
              props.onMarketplaceListingConsumed?.();
            }
            props.onOpenChange(open);
          }}
          onTrySkill={
            composerFree()
              ? (agentId, skill) => appendExample(agentId, (target) => controller.appendSkillExample(target, skill))
              : undefined
          }
          onCreateSkill={
            composerFree()
              ? (agentId) => appendExample(agentId, (target) => controller.startSkillCreation(target))
              : undefined
          }
          onAgentInstalled={props.onAgentInstalled}
          initialPluginSlug={props.pluginSlug ?? undefined}
          initialPluginConnect={props.pluginConnect}
          onInitialPluginSlugConsumed={props.onPluginSlugConsumed}
          initialListing={props.marketplaceListing ?? undefined}
          onInitialListingConsumed={props.onMarketplaceListingConsumed}
          mcpToolRuntimeNote={props.mcpToolRuntimeNote}
          mcpSignInRequest={props.mcpSignInRequest}
          onMcpSignInRequestHandled={props.onMcpSignInRequestHandled}
          onMcpSignIns={props.onMcpSignIns}
          integrationStatusServerId={integrationStatusServerId()}
          integrationStatusRemote={props.server?.kind === "remote"}
          builtInPages={builtInPages()}
          onBuiltInSignIn={builtInSignIn()}
          onRunPluginPrompt={
            composerFree()
              ? (agentId, prompt) =>
                  appendExample(agentId, (target) => controller.appendPluginPrompt(target, prompt.text))
              : undefined
          }
        />
      </Loading>
    </Show>
  );
}

/**
 * Connect on a chat suggestion card for a catalog plugin: its connect step in a dialog over the chat,
 * on the same server data as the Marketplace. The person stays in the chat. A connector's connect step
 * is on its page, so the clients open Marketplace for it.
 */
export function MarketplaceAppConnectOverlay(props: {
  /** The app to connect. Absent: no connect step runs. */
  target: ComponentProps<typeof MarketplaceAppConnect>["target"] | null | undefined;
  browserRuntime?: BrowserViewRuntime | undefined;
  onMcpSignIns?: ComponentProps<typeof MarketplaceAppConnect>["onMcpSignIns"];
  server: ServerSummary | undefined;
  agents: readonly MarketplaceAgentRow[];
  activeAgentId: string;
  /** The connectors of `server`. */
  connectors?: ConnectorRegistry | undefined;
  /** What the connect step calls. Absent: this computer's bridge. */
  calls?: MarketplaceCalls | undefined;
  /** This computer runs macOS. The web client leaves it out. */
  macOS?: boolean | undefined;
  /** The connect step ended: connected, closed, or failed with a toast. */
  onDone: () => void;
  /** Opens the app's Marketplace page, for an app that cannot connect here. The page tells why. */
  onOpenPage: (appId: string) => void;
}) {
  const access = createMarketplaceServerAccess(props);
  return (
    <Show when={props.target} keyed>
      {(target) => (
        <Loading>
          <MarketplaceAppConnect
            {...access.props}
            target={target}
            onMcpSignIns={props.onMcpSignIns}
            calls={props.calls}
            macOS={props.macOS}
            connectors={props.connectors}
            onDone={props.onDone}
            onOpenPage={props.onOpenPage}
          />
        </Loading>
      )}
    </Show>
  );
}

/**
 * What the Marketplace reads from the server on screen: the agents a skill can go to, the hosts that
 * install, and where an app connects. The Marketplace page and the connect step of a chat card share
 * it, so the two cannot drift apart. The props are getters, so they follow the server.
 */
function createMarketplaceServerAccess(props: {
  server: ServerSummary | undefined;
  agents: readonly MarketplaceAgentRow[];
  activeAgentId: string;
  browserRuntime?: BrowserViewRuntime | undefined;
}) {
  /* A memo: the Marketplace reads this prop when a sign-in starts, also from an effect, and a
     conditional expression in a prop makes a new memo on each read. An effect cannot make one, so an
     agent card's Sign in stopped there. The live view streams the active server, which is the one the
     Marketplace opens for. The host shows its private sign-in tab only to an owner or admin: a member
     gets a sentence. */
  const pluginHostView = createMemo(() =>
    props.server?.kind === "remote" &&
    serverSupportsCapability(props.server, "mcp-sign-in-v1") &&
    serverSupportsCapability(props.server, "browser-view")
      ? {
          runtime: props.browserRuntime ?? conversationPort().browser,
          clipboard: serverSupportsCapability(props.server, "browser-view-clipboard"),
        }
      : undefined,
  );
  const manage = createMemo(() => serverCanAdminister(props.server, "skills-admin-v1"));
  /* A plugin's app is an MCP server, which the host holds. A joined server takes one over
     `mcp-servers-v1` from an admin, or from a member with `mcp-member-access-v1`; another member
     browses the listings and installs nothing. */
  const pluginServerId = createMemo(() => (serverCanManageMcp(props.server) ? props.server.id : undefined));
  /* Why a joined server's apps do not connect, so the app page says it rather than hide Connect. A
     host always lists capabilities, so an empty list on a live connection is one that this app has
     not read yet. An offline, failed or incompatible server has its own notice. */
  const pluginsBlocked = createMemo((): MarketplaceAppsBlock | undefined => {
    const server = props.server;
    if (server?.kind !== "remote" || pluginServerId()) return undefined;
    if (!server.compatibility?.capabilities.length)
      return server.state === "connecting" || server.state === "online" ? { reason: "checking" } : undefined;
    const member = serverSupportsCapability(server, "mcp-servers-v1") && !serverRoleCanAdminister(server);
    return { reason: member ? "member" : "update", host: server.name };
  });
  return {
    manage,
    props: {
      get agents() {
        return manage() ? props.agents : [];
      },
      get activeAgentId() {
        return manage() ? props.activeAgentId : "";
      },
      get hostServerId() {
        return remoteAdminServer(props.server, "skills-admin-v1")?.id;
      },
      get agentServerId() {
        return remoteAdminServer(props.server, "agent-install-v1")?.id;
      },
      get agentUpdateServerId() {
        return remoteAdminServer(props.server, "agent-update-v1")?.id;
      },
      get pluginHostView() {
        return pluginHostView();
      },
      get pluginServerId() {
        return pluginServerId();
      },
      get pluginsBlocked() {
        return pluginsBlocked();
      },
      get pluginSignInApp() {
        return serverSupportsCapability(props.server, "mcp-sign-in-app-v1");
      },
      get pluginHostName() {
        const server = props.server;
        return server?.kind === "remote" && serverCanManageMcp(server) ? server.name : undefined;
      },
      get pluginSignInRelay() {
        const server = props.server;
        return server?.kind === "remote" && serverSupportsCapability(server, "sign-in-relay-v1");
      },
      get pluginAccounts() {
        return serverSupportsCapability(props.server, "mcp-accounts-v1");
      },
      get pluginAccess() {
        return serverCanAdminister(props.server, "mcp-access-v1");
      },
    },
  };
}

/**
 * A shared agent from an agent link. It is added where a marketplace agent is: on the selected joined
 * server when this account administers it, otherwise on this computer.
 */
export function SharedAgentInstallOverlay(props: {
  templateId: string | null | undefined;
  server: ServerSummary | undefined;
  /** Absent: this computer's bridge. */
  calls?: AgentTemplateInstallCalls | undefined;
  onOpenLink: (url: string) => void;
  onClose: () => void;
  onInstalled: (agent: AddedAgent, serverId?: string) => Promise<void>;
}) {
  return (
    <Show when={props.templateId}>
      {(templateId) => (
        <Loading>
          <AgentTemplateInstall
            templateId={templateId()}
            server={remoteAdminServer(props.server, "agent-install-v1")}
            calls={props.calls}
            onOpenLink={props.onOpenLink}
            onClose={props.onClose}
            onInstalled={props.onInstalled}
          />
        </Loading>
      )}
    </Show>
  );
}

/**
 * Settings for one server. The Storage and Updates sections are gated on the server here: a host
 * without `storage-v1` has no Storage section at all.
 */
export function ServerSettingsOverlay(
  props: Omit<ServerSettingsModalProps, "storage" | "hostUpdate"> & {
    storage: Omit<ServerStorageOptions, "canManage">;
    hostUpdate: ServerUpdateOptions;
  },
) {
  const modal = omit(props, "storage", "hostUpdate");
  return (
    <Loading>
      <ServerSettingsModal
        {...modal}
        storage={
          serverHasStorage(props.server)
            ? {
                ...props.storage,
                canManage: canManageStorage(props.server),
                backgroundProcesses: serverHasBackgroundProcesses(props.server),
              }
            : undefined
        }
        hostUpdate={
          remoteUpdateServer(props.server)
            ? { ...props.hostUpdate, canManage: serverRoleCanAdminister(props.server) }
            : undefined
        }
      />
    </Loading>
  );
}

/**
 * Search across every conversation on the active server. Its `mode` also makes it the scoped search of
 * one bot, and the picker of a new session.
 */
export function GlobalSearchOverlay(props: ComponentProps<typeof GlobalSearch>) {
  const search = omit(props, "open");
  return (
    <Show when={props.open}>
      <Loading>
        <GlobalSearch open={true} {...search} />
      </Loading>
    </Show>
  );
}

/** A new channel. Channels is the one domain both clients provide as a context. */
export function ChannelCreateOverlay() {
  const channels = useChannels();
  return (
    <>
      <Show when={channels.state.editing === "create"}>
        <ChannelCreateDialog />
      </Show>
      <Show when={channels.state.editing === "join"}>
        <ChannelJoinDialog />
      </Show>
      <SharedRoomDialogs />
    </>
  );
}
