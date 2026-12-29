import { foreignProvider, isKnownAgentProvider } from "@pokebots/contracts/agent-providers";
import {
  type AgentPermissionLevel,
  type AgentReasoningEffort,
  agentNextProviderAccountId,
  agentPermissionLevel,
  DEFAULT_AGENT_ACCESS,
  DEFAULT_PROVIDER_ACCOUNT_ID,
  workspaceAccessEnforced,
} from "@pokebots/contracts/ipc";
import type { AppTextKey } from "@pokebots/i18n";
import type { ProviderModelPicker } from "@pokebots/ui/components/ProviderModelPicker";
import { findModelOption } from "@pokebots/ui/components/provider-accounts";
import { useText } from "@pokebots/ui/text";
import type { ComponentProps } from "@solidjs/web";
import { usePlatform } from "../../platform";
import { shortcutPlatform } from "../shortcuts/shortcut-platform";
import { useConversationViewScope } from "./conversation-scope";

const ACCESS_LABEL = {
  workspace: "agentSettings.access.workspace",
  ask: "agentSettings.access.ask",
  full: "agentSettings.access.full",
} as const satisfies Record<AgentPermissionLevel, AppTextKey>;

/**
 * The model picker of the open agent, as the Model row of the details pane. A model, effort,
 * provider or account chosen during a turn applies from the next turn. While it is open, ⌘1 to ⌘9
 * choose a model, as they did in the message box chip. `"field"` is the pane row, with no access
 * footer because the pane has its own Access row. `"composer"` is the chip in the message box.
 */
export function useAgentModelPicker(
  surface: "field" | "composer" = "field",
): () => ComponentProps<typeof ProviderModelPicker> {
  const { t } = useText();
  const platform = usePlatform();
  const {
    fastMode,
    ultrafast,
    fastModeChange,
    props,
    selectAndConfirmModel,
    selectAndConfirmReasoning,
    setActiveRightPanel,
    settingsModel,
    settingsProvider,
    settingsReasoning,
  } = useConversationViewScope();
  /**
   * The keyboard: the one that main reports on desktop. The web client has a fixed app info, so the
   * browser's guess counts there.
   */
  const composer = surface === "composer";
  /** The message box chip keeps the Access footer, so a click on it opens the setting in the details pane. */
  const access = () => {
    const agent = props.agent;
    if (!composer || !agent || props.agentAutoApproves === undefined) return undefined;
    const level = agentPermissionLevel({
      access: agent.access ?? DEFAULT_AGENT_ACCESS,
      autoApprove: props.agentAutoApproves,
    });
    return { label: t(ACCESS_LABEL[level]), onOpen: () => setActiveRightPanel("settings") };
  };
  const keyboard = () => shortcutPlatform(platform.appInfoLoadedFromHost() ? platform.appInfo()?.platform : undefined);
  /**
   * While a side thread (or a new one) is open and the host lets a thread pick its own model, the
   * picker shows that thread's runtime and changes only it. The agent and its other chats keep theirs.
   */
  const threadRuntime = () => {
    const control = props.threads?.runtime;
    if (!control) return undefined;
    return {
      control,
      current: control.pending === undefined ? (control.current ?? props.agent) : (control.pending ?? props.agent),
    };
  };
  return () => {
    const thread = threadRuntime();
    if (thread?.current && !foreignProvider(thread.current.provider)) {
      const { control, current } = thread;
      const provider = isKnownAgentProvider(current.provider) ? current.provider : settingsProvider();
      // A thread with no account of its own uses the agent's on the agent's provider, else the own sign-in.
      const agentAccount = (id: string) =>
        (props.agent?.provider === id ? agentNextProviderAccountId(props.agent) : undefined) ??
        DEFAULT_PROVIDER_ACCOUNT_ID;
      const ownAccount = "providerAccountId" in current && current !== props.agent ? current.providerAccountId : null;
      const choose = (
        model: string,
        selectedProvider: typeof provider,
        providerAccountId?: string | null,
        preferred?: AgentReasoningEffort,
      ) => {
        const option = findModelOption(props.modelOptions, props.agentStatus.providers, selectedProvider, model);
        if (!option) return;
        const wanted = preferred ?? current.reasoningEffort;
        const reasoningEffort = option.supportedReasoningEfforts.includes(wanted)
          ? wanted
          : option.defaultReasoningEffort;
        void control.onChange({
          provider: selectedProvider,
          model,
          reasoningEffort,
          ...(providerAccountId === undefined ? {} : { providerAccountId }),
        });
      };
      return {
        variant: surface,
        provider,
        value: current.model,
        reasoningEffort: current.reasoningEffort,
        modelOptions: props.modelOptions,
        agentStatus: props.agentStatus,
        runtimeStatuses: props.providerRuntimeStatuses,
        customProviders: props.customProviders,
        customAgents: props.customAgents,
        onDownloadProvider: props.onDownloadProvider,
        onCancelProviderDownload: props.onCancelProviderDownload,
        onConnectProvider: props.onConnectProvider,
        canConnectProvider: props.canConnectProvider,
        onManageProviders: props.onManageProviders,
        disabledReason: t("conversation.header.modelsUnavailable"),
        accountChoice: control.accountChoice,
        providerAccountId: ownAccount,
        ...(control.accountChoice ? { threadAccount: agentAccount } : {}),
        workspaceOnly: props.agent ? workspaceAccessEnforced(props.agent) : false,
        accountUsage: props.accountUsage,
        // Speed belongs to the agent: a thread picks only provider, account, model and effort.
        onChange: choose,
        onReasoningEffortChange: (effort) => choose(current.model, provider, undefined, effort),
        onUseAgentModel: control.onInherit,
        shortcutPlatform: keyboard(),
      };
    }
    return {
      variant: surface,
      provider: settingsProvider(),
      foreignProvider: props.agent ? foreignProvider(props.agent.provider) : undefined,
      value: settingsModel(),
      reasoningEffort: settingsReasoning(),
      modelOptions: props.modelOptions,
      agentStatus: props.agentStatus,
      runtimeStatuses: props.providerRuntimeStatuses,
      customProviders: props.customProviders,
      customAgents: props.customAgents,
      onDownloadProvider: props.onDownloadProvider,
      onCancelProviderDownload: props.onCancelProviderDownload,
      onConnectProvider: props.onConnectProvider,
      canConnectProvider: props.canConnectProvider,
      onManageProviders: props.onManageProviders,
      disabledReason: t("conversation.header.modelsUnavailable"),
      accountChoice: true,
      providerAccountId: props.agent ? agentNextProviderAccountId(props.agent) : undefined,
      workspaceOnly: props.agent ? workspaceAccessEnforced(props.agent) : false,
      accountUsage: props.accountUsage,
      onChange: (model, provider, accountId, effort) => void selectAndConfirmModel(model, provider, accountId, effort),
      onReasoningEffortChange: (effort) => void selectAndConfirmReasoning(effort),
      fastMode: fastMode(),
      ultrafast: ultrafast(),
      onFastModeChange: fastModeChange(),
      shortcutPlatform: keyboard(),
      access: access(),
    };
  };
}
