import type { ServerSummary } from "@pokebots/contracts/ipc";
import {
  AGENT_WELCOME_CAPABILITY,
  TEAM_AGENT_CREATE_MODEL_CAPABILITY,
} from "@pokebots/contracts/team-protocol/current";
import { PROVIDER_ACCOUNTS_CAPABILITY } from "@pokebots/contracts/team-protocol/provider-accounts-v1";
import {
  FIRST_AGENT_SUGGESTIONS,
  type FirstAgentDraft,
  FirstAgentSetup,
} from "@pokebots/ui/features/agents/FirstAgentSetup";
import { NewAgentDialog } from "@pokebots/ui/features/agents/NewAgentDialog";
import { currentText } from "@pokebots/ui/text";
import { createEffect, createMemo, createSignal, flush, Show, untrack } from "solid-js";
import { desktopAnalytics } from "../../analytics";
import { useProviders } from "../../providers";
import { useAuth } from "../account/account-context";
import { useCustomAgents } from "../custom-agents/custom-agents-context";
import { useSetup } from "../onboarding/onboarding-context";
import { useOpenMachineAgent } from "../servers/machine-agent-open";
import { serverCanAdminister, serverSupportsCapability } from "../servers/server-capabilities";
import { useServerSettings } from "../servers/server-settings";
import { useServers } from "../servers/servers-context";
import { useAgentActions } from "./agent-actions";
import { newAgentInput } from "./agent-create-input";
import { resolveCreationModel } from "./agent-creation-model";
import { useAgents } from "./agents-context";
import { agentsPort } from "./agents-port";
import { withHostAccountUsage } from "./host-provider-accounts";
import { createNewAgentMachine } from "./new-agent-machine";

/**
 * The create-an-agent form. The first agent of a server takes over the conversation pane, with suggestions
 * and the model. Every other agent opens as a small dialog over the workspace: a face, a color and a name,
 * and the user sets the purpose and the model later in Edit agent. `mode` is derived from the agent list
 * rather than passed in because both are the same command with different copy.
 */
export function WorkspaceAgentSetup() {
  const {
    agentList,
    agentSetupDraft,
    setAgentSetupDraft,
    agentSetupError,
    creatingAgent,
    cancelAgentSetup,
    setAgentSetupError,
    setCreatingAgent,
    modelOptions,
    agentStatus,
    serverSetupChoice,
    hostAccountLimits,
    developmentCreation,
  } = useAgents();
  const { createAgent } = useAgentActions();
  const { setupState } = useSetup();
  const { customAgents } = useCustomAgents();
  const { activeServer, activeServerSupportsCapability } = useServers();
  const { openAgent } = useOpenMachineAgent();
  const {
    providerRuntimeStatuses,
    providerRuntimeDownloadsAvailable,
    downloadProviderRuntime,
    cancelProviderRuntimeDownload,
    connectProvider,
    providerAdminServerId,
    activeCustomProviders,
  } = useProviders();
  const { openServerSettings } = useServerSettings();
  const auth = useAuth();
  /**
   * The released Team API create route does not carry the account. Main sets it on
   * `provider-accounts-v1` after the create, so an owner or admin of a joined server with that
   * capability can choose it too. The host gives its accounts only to them.
   */
  const accountChoice = createMemo(() => serverCanAdminister(activeServer(), PROVIDER_ACCOUNTS_CAPABILITY));
  /** Provider downloads are the local machine's business, never a remote host's. */
  const localProviderDownloads = createMemo(
    () => activeServer()?.kind === "local" && providerRuntimeDownloadsAvailable(),
  );
  /** Providers are managed on this computer, or on a joined host by its owner or an admin. */
  const manageProviders = createMemo(() => activeServer()?.kind === "local" || providerAdminServerId() !== undefined);
  const openProviderSettings = (trigger: HTMLElement) => {
    const server = activeServer();
    if (server) openServerSettings(server.id, trigger, "providers");
  };
  /**
   * A remote host without the capability drops the pair in its frozen projection and starts the
   * agent on its own default, so the form offers no choice there: the backend default stands.
   */
  const createModelSupported = createMemo(
    () => activeServer()?.kind !== "remote" || activeServerSupportsCapability(TEAM_AGENT_CREATE_MODEL_CAPABILITY),
  );
  /**
   * The draft opens on the hard-coded default, which would bypass the saved setup choice and fail
   * outright after onboarding with a provider the default does not cover. Resolve it from the
   * saved choice and the live catalog until the user picks a model themselves. A joined server's
   * provider step chose for that server, so its choice comes first. A chosen reasoning level
   * also stops it, so the development default's level does not replace the user's.
   */
  const [modelTouched, setModelTouched] = createSignal(false);
  createEffect(
    () => ({
      touched: modelTouched(),
      setup: serverSetupChoice() ?? setupState(),
      options: modelOptions(),
      status: agentStatus(),
      development: developmentCreation(),
      draft: agentSetupDraft(),
    }),
    ({ touched, setup, options, status, development, draft }) => {
      if (touched) return;
      const resolved = resolveCreationModel(setup, options, status, development);
      if (!resolved) return;
      if (
        draft.provider === resolved.provider &&
        draft.model === resolved.model &&
        draft.reasoningEffort === resolved.reasoningEffort
      )
        return;
      setAgentSetupDraft({
        ...draft,
        provider: resolved.provider,
        model: resolved.model,
        reasoningEffort: resolved.reasoningEffort,
      });
    },
  );

  /**
   * Whether this is the first agent, read once. The new agent joins the list before the form closes, and the
   * form must not change from the page to the dialog while it saves.
   */
  const first = untrack(() => agentList().length === 0);
  const machine = createNewAgentMachine(first);
  const otherMachine = () => {
    const server = machine?.server();
    return server && server.id !== activeServer()?.id ? server : undefined;
  };

  /**
   * Makes the agent on another computer and opens it there. The draft's model and account are of the
   * open computer, so the other one starts its own default.
   */
  async function createOnOtherMachine(server: ServerSummary, draft: FirstAgentDraft): Promise<void> {
    if (creatingAgent()) return;
    const analytics = desktopAnalytics.scope();
    setCreatingAgent(true);
    setAgentSetupError(null);
    try {
      const welcomeSupported = server.kind === "local" || serverSupportsCapability(server, AGENT_WELCOME_CAPABILITY);
      const agent = await agentsPort().agent.createAgent(newAgentInput(draft, false, welcomeSupported), server.id);
      analytics.track("agent_action", { action: "create", result: "succeeded" });
      // The form holds the window on this computer while it saves, so it lets go before the switch.
      setCreatingAgent(false);
      flush();
      cancelAgentSetup();
      flush();
      await openAgent(server.id, agent.id);
    } catch (error) {
      analytics.track("agent_action", { action: "create", result: "failed", failure_code: "create_failed" });
      const { t, errorMessage } = currentText();
      setAgentSetupError(errorMessage(error, t("agent.error.createFailed")));
      setCreatingAgent(false);
    }
  }

  function submit(draft: FirstAgentDraft): void {
    machine?.remember();
    const other = otherMachine();
    if (other) void createOnOtherMachine(other, draft);
    else void createAgent(draft);
  }

  /** A change of the model or the account means the user chose it, so the saved setup stops resolving it. */
  function changeDraft(next: FirstAgentDraft): void {
    const current = agentSetupDraft();
    if (
      next.provider !== current.provider ||
      next.model !== current.model ||
      next.reasoningEffort !== current.reasoningEffort ||
      next.providerAccountId !== current.providerAccountId
    )
      setModelTouched(true);
    setAgentSetupDraft(next);
  }

  return (
    <Show
      when={first}
      fallback={
        <NewAgentDialog
          value={agentSetupDraft()}
          submitting={creatingAgent()}
          error={agentSetupError()}
          machine={machine?.choice}
          onChange={changeDraft}
          onSubmit={submit}
          onCancel={cancelAgentSetup}
        />
      }
    >
      <FirstAgentSetup
        value={agentSetupDraft()}
        suggestions={FIRST_AGENT_SUGGESTIONS}
        mode={agentList().length === 0 ? "first" : "additional"}
        submitting={creatingAgent()}
        error={agentSetupError()}
        machine={machine?.choice}
        // The models are of the open computer: another computer starts its own default.
        modelOptions={createModelSupported() && !otherMachine() ? modelOptions() : undefined}
        agentStatus={agentStatus()}
        accountChoice={accountChoice()}
        accountUsage={accountChoice() ? withHostAccountUsage(auth.accountUsage(), hostAccountLimits()) : undefined}
        runtimeStatuses={localProviderDownloads() ? providerRuntimeStatuses() : undefined}
        customProviders={activeCustomProviders()}
        // The custom agents are this computer's. A joined host's picker counts its own from its models.
        customAgents={activeServer()?.kind === "local" ? customAgents() : undefined}
        onDownloadProvider={localProviderDownloads() ? downloadProviderRuntime : undefined}
        onCancelProviderDownload={localProviderDownloads() ? cancelProviderRuntimeDownload : undefined}
        onConnectProvider={localProviderDownloads() ? connectProvider : undefined}
        onAddCustomProvider={manageProviders() ? openProviderSettings : undefined}
        onManageProviders={manageProviders() ? openProviderSettings : undefined}
        onChange={changeDraft}
        onSubmit={submit}
        onCancel={agentList().length > 0 ? cancelAgentSetup : undefined}
      />
    </Show>
  );
}
