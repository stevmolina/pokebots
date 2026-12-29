import {
  type AgentModelOption,
  type AgentProviderId,
  type AgentReasoningEffort,
  type AgentTaskRuntime,
  AUTO_MACHINE_ID,
  changedThreadAccount,
  DEFAULT_PROVIDER_ACCOUNT_ID,
  HOME_MACHINE_ID,
  providerDisplayName,
  type UpdateAgentTaskRuntimeInput,
} from "@pokebots/contracts/ipc";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { Typography } from "heroui-native";
import Check from "lucide-react-native/icons/check";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import Search from "lucide-react-native/icons/search";
import { useRef, useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useCSSVariable } from "uniwind";
import { AgentSpeedField } from "@/features/agents/components/agent-host-fields";
import {
  EFFORT_LABELS,
  useProviderAccountName,
  useProviderAccounts,
} from "@/features/agents/components/agent-runtime-fields";
import { localModelName, withAccountModels } from "@/features/agents/model/agent-model-picker";
import { modelSheetProviders, modelSheetRows, shortModelName } from "@/features/agents/model/model-sheet";
import { currentMachineId, isAutoPlacement, offeredMachines } from "@/features/agents/model/run-on";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { useQueuedTaskRunOn } from "@/features/chat/context/outbox-context";
import { draftMachineId, useDraftRunOn } from "@/features/chat/model/draft-run-on";
import { setDraftThreadRuntime, useDraftThreadRuntime } from "@/features/chat/model/draft-thread-runtime";
import { isLocalSessionId, isUnstartedSession } from "@/features/chat/model/local-session";
import { PreviewChips } from "@/features/design-preview/components/preview-page";
import { PreviewGlass } from "@/features/design-preview/components/preview-parts";
import { ProviderMark } from "@/features/servers/components/provider-mark";
import { planLimitWindowLabel, usePlanLimits } from "@/features/servers/model/plan-limits";
import {
  SettingsContent,
  SettingsNote,
  SettingsRow,
  SettingsSection,
} from "@/features/settings/components/settings-content";
import { type MobileAgent, useMobileWorkspace } from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { showsOnline } from "@/features/workspace/model/server-status";
import { APP_FONT } from "@/shared/lib/app-font";
import { useCalmColors } from "@/shared/lib/calm-colors";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

/** The height of the search field at the bottom of the sheet. */
const SEARCH_HEIGHT = 48;

/**
 * The agent's model in the new design, laid out as the Connect apps sheet of the reference: provider
 * chips on top (the agent's provider first), the agent's model first with its reasoning and speed
 * right under it, the server's older models folded under one row, and a search over every provider
 * at the bottom. A tap saves at once, as the Runtime page saves its model. The Runtime page stays
 * under "More model settings" for the provider account and the other settings.
 */
export function AgentCalmModelScreen() {
  const { t } = useText();
  // `taskId` opens the sheet from inside a thread, or a new session. `scope` lets the caller start
  // on the agent default while still allowing a switch to this thread.
  const {
    agentId,
    serverId: serverParam,
    taskId,
    scope: scopeParam,
  } = useLocalSearchParams<{ agentId: string; serverId?: string; taskId?: string; scope?: string }>();
  const workspace = useMobileWorkspace();
  const serverId = serverParam ?? workspace.activeServer.id;
  const agent = workspace.agents.find((candidate) => candidate.id === agentId && candidate.serverId === serverId);
  if (!agent)
    return (
      <SettingsContent>
        <Typography.Paragraph>{t("mobile.agent.edit.gone")}</Typography.Paragraph>
      </SettingsContent>
    );
  return <CalmModelList agent={agent} taskId={taskId} initialScope={scopeParam === "agent" ? "agent" : "thread"} />;
}

type ModelEditScope = "thread" | "agent";

function CalmModelList({
  agent,
  taskId,
  initialScope,
}: {
  agent: MobileAgent;
  taskId?: string | undefined;
  initialScope: ModelEditScope;
}) {
  const { t, format, errorMessage } = useText();
  const accent = String(useCSSVariable("--pokebots-accent"));
  const workspace = useMobileWorkspace();
  const queryScope = useQueryScope();
  const queryClient = useQueryClient();
  const serverId = agent.serverId;
  const host = workspace.servers.find((candidate) => candidate.id === serverId);
  const available = showsOnline(host);
  // A host with `agent-thread-runtime-v1` lets a side thread pick its own model, or switch to the
  // agent default from the same sheet.
  const canScopeThread = taskId !== undefined && taskId !== "" && workspace.canSetThreadRuntime(serverId);
  const [scope, setScope] = useState<ModelEditScope>(canScopeThread ? initialScope : "agent");
  const threadScope = canScopeThread && scope === "thread";
  const isDraft = isUnstartedSession(taskId);
  const draftPick = useDraftThreadRuntime(serverId, agent.id, taskId);
  const taskList = useQuery({
    queryKey: queryKeys.agentTasks(queryScope, serverId, agent.id),
    queryFn: () => workspace.loadAgentTasks(agent.id, serverId),
    enabled: available && canScopeThread && !isDraft,
    retry: false,
  });
  const task = threadScope ? taskList.data?.tasks.find((item) => item.id === taskId) : undefined;
  const agentRuntime = { provider: agent.provider, model: agent.model, reasoningEffort: agent.reasoningEffort };
  const agentEffectiveRuntime = agent.pendingRuntime ?? agentRuntime;
  const currentRuntime = threadScope
    ? ((isDraft ? draftPick : task?.runtime) ?? (isDraft ? agentEffectiveRuntime : agentRuntime))
    : agentRuntime;
  const run = threadScope
    ? task?.pendingRuntime === undefined
      ? currentRuntime
      : (task.pendingRuntime ?? agentEffectiveRuntime)
    : agentEffectiveRuntime;
  /** The own choice of this thread for its next turn, or nothing while it follows its agent. */
  const threadRuntime = isDraft ? draftPick : task?.pendingRuntime === undefined ? task?.runtime : task.pendingRuntime;
  const placementScope = available && workspace.canChooseSessionMachine(serverId);
  const supportsAuto = workspace.canAutoPlaceSession(serverId);
  const session = taskId || null;
  const runOnPick = useDraftRunOn(serverId, agent.id, taskId);
  const queuedPick = useQueuedTaskRunOn(serverId, agent.id, isDraft, isLocalSessionId(taskId) ? taskId : undefined);
  const placements = useQuery({
    queryKey: queryKeys.sessionPlacements(queryScope, serverId, agent.id),
    queryFn: () => workspace.loadSessionPlacements(agent.id, serverId),
    enabled: placementScope && supportsAuto && session !== null && !isDraft,
    refetchOnMount: "always",
    retry: false,
  });
  const machines = useQuery({
    queryKey: queryKeys.sessionMachines(queryScope, serverId, agent.id),
    queryFn: () => workspace.loadSessionMachines(agent.id, serverId),
    enabled: placementScope,
    retry: false,
  });
  const autoPicked = !isDraft && supportsAuto && isAutoPlacement(placements.data, session);
  const showAutoChoice = isDraft && supportsAuto;
  const showRunOn =
    placementScope &&
    (showAutoChoice ||
      autoPicked ||
      offeredMachines(machines.data?.machines).length > 0 ||
      Boolean(machines.data?.independentServers?.length));
  const machineId = isDraft
    ? draftMachineId(runOnPick ?? queuedPick, supportsAuto)
    : currentMachineId(placements.data, session);
  const machineName =
    machines.data?.machines.find((machine) => machine.id === machineId)?.name ||
    (machineId === HOME_MACHINE_ID ? t("mobile.agent.runOn.home") : undefined);
  const runOnValue =
    autoPicked && machineName
      ? t("mobile.agent.runOn.autoMachine", { machine: machineName })
      : autoPicked || machineId === AUTO_MACHINE_ID
        ? t("mobile.agent.runOn.auto")
        : showAutoChoice
          ? machineName
          : undefined;
  const [saving, setSaving] = useState(false);
  // One save at a time: a second tap before the first answer does nothing.
  const pending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  // The provider chip that is open. Null opens the agent's provider.
  const [chip, setChip] = useState<AgentProviderId | null>(null);
  // The account for the next model tap on a provider that this thread does not use yet.
  const [accountPick, setAccountPick] = useState<{ provider: AgentProviderId; id: string } | null>(null);
  const [search, setSearch] = useState("");
  const [showOlder, setShowOlder] = useState(false);
  const muted = String(useCSSVariable("--pokebots-text-grouped-secondary"));
  const models = useQuery({
    queryKey: queryKeys.agentModels(queryScope, serverId),
    queryFn: () => workspace.loadAgentModels(serverId),
    enabled: available,
    retry: false,
  });
  // The models that only the agent's chosen account serves join its provider's list, as on the Runtime page.
  const { accounts } = useProviderAccounts(agent, available);
  const accountName = useProviderAccountName();
  const planLimits = usePlanLimits(serverId);
  const agentAccountId = accounts?.agents.find((entry) => entry.agentId === agent.id)?.accountId;
  // A thread with no account of its own uses the agent's on the agent's provider, else the own sign-in.
  const accountOf = (provider: AgentProviderId): string => {
    if (accountPick?.provider === provider && provider !== run.provider) return accountPick.id;
    const own = threadScope && provider === run.provider ? threadRuntime?.providerAccountId : undefined;
    return own ?? (provider === agent.provider ? agentAccountId : undefined) ?? DEFAULT_PROVIDER_ACCOUNT_ID;
  };
  const openProvider = chip ?? run.provider;
  const accountModels =
    accounts?.providers
      .find((entry) => entry.provider === openProvider)
      ?.accounts.find((account) => openProvider && account.id === accountOf(openProvider))?.models ?? [];
  /** The accounts that this thread can choose. An account is signed in on the server, so a runner has none. */
  const accountsOf = (provider: AgentProviderId) => {
    if (!threadScope || !workspace.canSetThreadAccount(serverId)) return [];
    if (!isDraft && machineId !== HOME_MACHINE_ID) return [];
    const list = accounts?.providers.find((entry) => entry.provider === provider)?.accounts ?? [];
    return list.length > 1 ? list : [];
  };
  /** What is left of each plan window of an account. */
  const accountUsage = (provider: AgentProviderId, id: string): string | undefined =>
    planLimits.rows
      .find((row) => row.provider === provider && (row.accountId ?? DEFAULT_PROVIDER_ACCOUNT_ID) === id)
      ?.windows.map(
        (window) =>
          `${planLimitWindowLabel(window.durationMins, t)}: ${t("mobile.server.planLimits.left", { percent: window.remainingPercent })}`,
      )
      .join(" · ") || undefined;
  const allModels = [
    ...(models.data ?? []).filter((option) => option.provider !== openProvider),
    ...withAccountModels(models.data?.filter((option) => option.provider === openProvider) ?? [], accountModels),
  ].map((option) => localModelName(option, t("status.provider.latestOpus")));
  // An agent of a provider that the server names itself, such as a custom agent, keeps the Runtime page.

  async function choose(option: AgentModelOption): Promise<void> {
    if (saving || !available) return;
    if (option.provider === run.provider && option.id === run.model) return;
    if (pending.current) return;
    pending.current = true;
    void haptics.selection();
    setSaving(true);
    setError(null);
    try {
      const effort =
        run.reasoningEffort && option.supportedReasoningEfforts.includes(run.reasoningEffort)
          ? run.reasoningEffort
          : option.defaultReasoningEffort;
      if (threadScope)
        await saveThreadRuntime({
          provider: option.provider,
          model: option.id,
          reasoningEffort: effort,
          // Another provider starts on the account that its page shows. The same provider keeps the account.
          ...(option.provider !== run.provider && accountsOf(option.provider).length > 0
            ? { providerAccountId: accountOf(option.provider) }
            : {}),
        });
      else
        await workspace.updateAgent(
          { agentId: agent.id, provider: option.provider, model: option.id, reasoningEffort: effort },
          agent.serverId,
        );
      if (option.provider !== run.provider) setChip(null);
    } catch (cause) {
      setError(errorMessage(cause, t("mobile.agent.edit.failed")));
      void haptics.notification("error");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  /** Saves the model of this thread; a new thread keeps it until its first message. */
  async function saveThreadRuntime(runtime: AgentTaskRuntime): Promise<void> {
    if (isDraft) {
      const providerAccountId = changedThreadAccount(runtime, draftPick);
      setDraftThreadRuntime(
        serverId,
        agent.id,
        { ...runtime, ...(providerAccountId ? { providerAccountId } : {}) },
        taskId,
      );
      return;
    }
    await updateThread(runtime);
  }

  async function updateThread(change: Omit<UpdateAgentTaskRuntimeInput, "agentId" | "taskId">): Promise<void> {
    await workspace.updateAgentTaskRuntime({ agentId: agent.id, taskId: taskId ?? "", ...change }, serverId);
    await queryClient.invalidateQueries({ queryKey: queryKeys.agentTasks(queryScope, serverId, agent.id) });
  }

  /** Moves this thread to an account of its provider, or keeps the account for the next model tap. */
  async function chooseAccount(provider: AgentProviderId, id: string): Promise<void> {
    if (saving || !available || pending.current) return;
    if (provider !== run.provider) {
      void haptics.selection();
      setAccountPick({ provider, id });
      return;
    }
    if (!run.model || !run.reasoningEffort || threadRuntime?.providerAccountId === id) return;
    pending.current = true;
    void haptics.selection();
    setSaving(true);
    setError(null);
    try {
      await saveThreadRuntime({
        provider,
        model: run.model,
        reasoningEffort: run.reasoningEffort,
        providerAccountId: id,
      });
    } catch (cause) {
      setError(errorMessage(cause, t("mobile.agent.edit.failed")));
      void haptics.notification("error");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  async function changeThreadDefault(change: { inherit: true } | { cancelPending: true }): Promise<void> {
    if (pending.current || !available) return;
    pending.current = true;
    setSaving(true);
    setError(null);
    try {
      await updateThread(change);
    } catch (cause) {
      setError(errorMessage(cause, t("mobile.agent.edit.failed")));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  async function undoAgentPending(): Promise<void> {
    if (pending.current || !available || !agent.provider || !agent.model) return;
    pending.current = true;
    void haptics.selection();
    setSaving(true);
    setError(null);
    try {
      await workspace.updateAgent(
        {
          agentId: agent.id,
          provider: agent.provider,
          model: agent.model,
          ...(agent.reasoningEffort ? { reasoningEffort: agent.reasoningEffort } : {}),
          ...(agentAccountId ? { providerAccountId: agentAccountId } : {}),
        },
        agent.serverId,
      );
      setChip(null);
    } catch (cause) {
      setError(errorMessage(cause, t("mobile.agent.edit.failed")));
      void haptics.notification("error");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  async function chooseEffort(effort: AgentReasoningEffort): Promise<void> {
    if (saving || !available || effort === run.reasoningEffort) return;
    if (pending.current) return;
    pending.current = true;
    void haptics.selection();
    setSaving(true);
    setError(null);
    try {
      if (threadScope && run.provider && run.model)
        await saveThreadRuntime({ provider: run.provider, model: run.model, reasoningEffort: effort });
      else await workspace.updateAgent({ agentId: agent.id, reasoningEffort: effort }, agent.serverId);
    } catch (cause) {
      setError(errorMessage(cause, t("mobile.agent.edit.failed")));
      void haptics.notification("error");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  const current = run.provider;
  const providers = current && !agent.foreignProvider ? modelSheetProviders(allModels, current) : [];
  const shownProvider = chip && providers.includes(chip) ? chip : current;
  const searching = search.trim() !== "";
  const rows =
    shownProvider && !agent.foreignProvider
      ? modelSheetRows(allModels, {
          provider: shownProvider,
          selection: { provider: current ?? shownProvider, id: run.model },
          search,
        })
      : null;

  const selectedRow = rows?.selected;
  const otherRows = rows?.main ?? [];
  const hasRows = Boolean(selectedRow) || otherRows.length > 0 || (rows?.older.length ?? 0) > 0;

  const modelRow = (option: AgentModelOption, on: boolean) => (
    <SettingsRow
      key={`${option.provider}:${option.id}`}
      checked={on}
      disclosure={false}
      disabled={saving}
      leading={<ProviderMark provider={option.provider} size={22} />}
      // A search lists every provider, so each row names its own.
      supportingText={searching ? providerDisplayName(option.provider) : undefined}
      trailing={
        on ? (
          <Check size={18} color={accent} strokeWidth={2} />
        ) : option.listing === "new" ? (
          <Typography type="body-xs" className="text-grouped-secondary">
            {t("mobile.agent.calmModel.new")}
          </Typography>
        ) : null
      }
      onPress={() => void choose(option)}
    >
      <Typography.Paragraph numberOfLines={1}>{shortModelName(option)}</Typography.Paragraph>
    </SettingsRow>
  );

  // The bar of this screen is solid (see its layout), so the list starts below it with no blur. The
  // search field floats over the end of the list.
  return (
    <>
      <SettingsContent headerOverlaysContent={false}>
        {canScopeThread ? (
          <View className="pb-1">
            <PreviewChips
              options={[
                { id: "thread" as const, label: t("mobile.agent.calmModel.scopeThread") },
                { id: "agent" as const, label: t("mobile.agent.calmModel.scopeAgent") },
              ]}
              value={scope}
              onChange={(next) => {
                void haptics.selection();
                setScope(next);
                setChip(null);
                setAccountPick(null);
                setError(null);
              }}
            />
          </View>
        ) : null}
        {threadScope ? (
          <SettingsNote>{t("mobile.agent.calmModel.threadNote")}</SettingsNote>
        ) : canScopeThread ? (
          <SettingsNote>{t("mobile.agent.calmModel.agentNote")}</SettingsNote>
        ) : null}
        {!threadScope && agent.pendingRuntime ? (
          <>
            <SettingsNote>
              {t("mobile.agent.calmModel.agentNextTurnDetail", {
                running: [
                  agentRuntime.model,
                  agentRuntime.reasoningEffort && t(EFFORT_LABELS[agentRuntime.reasoningEffort]),
                ]
                  .filter(Boolean)
                  .join(" · "),
                next: [
                  agent.pendingRuntime.model,
                  agent.pendingRuntime.reasoningEffort && t(EFFORT_LABELS[agent.pendingRuntime.reasoningEffort]),
                ]
                  .filter(Boolean)
                  .join(" · "),
              })}
            </SettingsNote>
            <SettingsSection>
              <SettingsRow disclosure={false} disabled={saving} onPress={() => void undoAgentPending()}>
                <Typography.Paragraph>{t("mobile.agent.calmModel.undoModelChange")}</Typography.Paragraph>
              </SettingsRow>
            </SettingsSection>
          </>
        ) : null}
        {threadScope && task?.pendingRuntime !== undefined ? (
          <>
            <SettingsNote>
              {t("mobile.agent.calmModel.modelNextTurnDetail", {
                running: [
                  currentRuntime.model,
                  currentRuntime.reasoningEffort && t(EFFORT_LABELS[currentRuntime.reasoningEffort]),
                ]
                  .filter(Boolean)
                  .join(" · "),
                next: [run.model, run.reasoningEffort && t(EFFORT_LABELS[run.reasoningEffort])]
                  .filter(Boolean)
                  .join(" · "),
              })}
            </SettingsNote>
            <SettingsSection>
              <SettingsRow disclosure={false} onPress={() => void changeThreadDefault({ cancelPending: true })}>
                <Typography.Paragraph>{t("mobile.agent.calmModel.undoModelChange")}</Typography.Paragraph>
              </SettingsRow>
            </SettingsSection>
          </>
        ) : null}
        {task && (task.runtime || task.pendingRuntime) && task.pendingRuntime !== null ? (
          <SettingsSection>
            <SettingsRow disclosure={false} onPress={() => void changeThreadDefault({ inherit: true })}>
              <Typography.Paragraph>{t("mobile.agent.calmModel.useAgentModel")}</Typography.Paragraph>
            </SettingsRow>
          </SettingsSection>
        ) : null}
        {isDraft && threadScope && draftPick ? (
          <SettingsSection>
            <SettingsRow
              disclosure={false}
              onPress={() => {
                setAccountPick(null);
                setDraftThreadRuntime(serverId, agent.id, null, taskId);
              }}
            >
              <Typography.Paragraph>{t("mobile.agent.calmModel.useAgentModel")}</Typography.Paragraph>
            </SettingsRow>
          </SettingsSection>
        ) : null}
        {error ? <SettingsNote>{error}</SettingsNote> : null}
        {!available ? (
          <SettingsNote>{t("mobile.agent.runtime.unavailable")}</SettingsNote>
        ) : models.isError ? (
          <SettingsSection>
            <SettingsRow disclosure={false} onPress={() => void models.refetch()}>
              <Typography.Paragraph>{t("mobile.agent.runtime.retryModels")}</Typography.Paragraph>
            </SettingsRow>
          </SettingsSection>
        ) : models.isPending ? (
          <SettingsNote>{t("mobile.agent.runtime.loadingModels")}</SettingsNote>
        ) : providers.length === 0 || !rows ? (
          <SettingsNote>{t("mobile.agent.runtime.noModels")}</SettingsNote>
        ) : (
          <>
            {providers.length > 1 ? (
              <ProviderChips
                providers={providers}
                value={searching ? null : (shownProvider ?? null)}
                onChange={(provider) => {
                  setSearch("");
                  setChip(provider);
                  setShowOlder(false);
                }}
              />
            ) : null}
            {shownProvider && !searching && accountsOf(shownProvider).length > 0 ? (
              <SettingsSection title={t("mobile.agent.runtime.account")}>
                {accountsOf(shownProvider).map((account, index) => {
                  const on = account.id === accountOf(shownProvider);
                  return (
                    <SettingsRow
                      key={account.id}
                      checked={on}
                      disclosure={false}
                      disabled={saving || account.state !== "connected"}
                      supportingText={accountUsage(shownProvider, account.id)}
                      trailing={on ? <Check size={18} color={accent} strokeWidth={2} /> : null}
                      onPress={() => void chooseAccount(shownProvider, account.id)}
                    >
                      <Typography.Paragraph numberOfLines={1}>{accountName(account, index)}</Typography.Paragraph>
                    </SettingsRow>
                  );
                })}
              </SettingsSection>
            ) : null}
            {selectedRow ? (
              <SettingsSection>
                {modelRow(selectedRow, true)}
                {selectedRow.reasoningEffortConfigurable !== false &&
                selectedRow.supportedReasoningEfforts.length > 1 ? (
                  <View className="gap-2 py-3">
                    <Typography type="body-xs" className="px-4 text-grouped-secondary">
                      {t("mobile.agent.runtime.reasoning")}
                    </Typography>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                      <PreviewChips
                        options={selectedRow.supportedReasoningEfforts.map((effort) => ({
                          id: effort,
                          label: t(EFFORT_LABELS[effort]),
                        }))}
                        value={run.reasoningEffort ?? selectedRow.defaultReasoningEffort}
                        onChange={(effort) => void chooseEffort(effort)}
                      />
                    </ScrollView>
                  </View>
                ) : null}
              </SettingsSection>
            ) : null}
            {selectedRow?.fastServiceTier && !searching && !threadScope ? (
              <AgentSpeedField agent={agent} server={host} available={available} model={selectedRow} />
            ) : null}
            {otherRows.length > 0 || rows.older.length > 0 ? (
              <SettingsSection>
                {otherRows.map((option) => modelRow(option, false))}
                {rows.older.length > 0 ? (
                  <SettingsRow
                    disclosure={false}
                    expanded={showOlder}
                    trailing={
                      <View className="flex-row items-center gap-2">
                        <Typography.Paragraph className="text-grouped-secondary">
                          {format.number(rows.older.length)}
                        </Typography.Paragraph>
                        <ChevronDown
                          size={18}
                          color={muted}
                          strokeWidth={1.5}
                          style={{ transform: [{ rotate: showOlder ? "180deg" : "0deg" }] }}
                        />
                      </View>
                    }
                    onPress={() => {
                      void haptics.selection();
                      setShowOlder((open) => !open);
                    }}
                  >
                    <Typography.Paragraph className="text-grouped-secondary">
                      {t("mobile.agent.calmModel.olderModels")}
                    </Typography.Paragraph>
                  </SettingsRow>
                ) : null}
                {showOlder ? rows.older.map((option) => modelRow(option, false)) : null}
              </SettingsSection>
            ) : null}
            {searching && !hasRows ? <SettingsNote>{t("mobile.agent.calmModel.noMatches")}</SettingsNote> : null}
          </>
        )}
        {showRunOn ? (
          <SettingsSection>
            <SettingsRow
              value={runOnValue ?? ""}
              onPress={() => {
                void haptics.impact("soft");
                router.push({
                  pathname: "/agent-info/[agentId]/run-on",
                  params: { agentId: agent.id, serverId: agent.serverId, ...(taskId ? { taskId } : {}) },
                });
              }}
            >
              <Typography.Paragraph>{t("mobile.agent.runOn.title")}</Typography.Paragraph>
            </SettingsRow>
          </SettingsSection>
        ) : null}
        <SettingsSection>
          <SettingsRow
            onPress={() => {
              void haptics.impact("soft");
              router.push({
                pathname: "/agent-info/[agentId]/runtime",
                params: { agentId: agent.id, serverId: agent.serverId },
              });
            }}
          >
            <Typography.Paragraph>{t("mobile.agent.calmModel.moreSettings")}</Typography.Paragraph>
          </SettingsRow>
        </SettingsSection>
        {/* Room for the search field, which floats over the end of the list. */}
        {providers.length > 0 ? <View style={{ height: SEARCH_HEIGHT }} /> : null}
      </SettingsContent>
      {available && providers.length > 0 && !models.isPending ? (
        <ModelSearchField value={search} onChange={setSearch} />
      ) : null}
    </>
  );
}

/** The search field at the bottom of the sheet, as in the Connect apps sheet. It rides above the keyboard. */
function ModelSearchField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useText();
  const colors = useCalmColors();
  const insets = useSafeAreaInsets();
  const bottom = Math.max(insets.bottom - 6, 12);
  return (
    <KeyboardStickyView style={{ position: "absolute", left: 0, right: 0, bottom }} offset={{ opened: bottom - 8 }}>
      <View style={{ marginHorizontal: 20 }}>
        <PreviewGlass height={SEARCH_HEIGHT}>
          <View className="flex-1 flex-row items-center gap-2.5" style={{ paddingLeft: 15, paddingRight: 8 }}>
            <Search size={20} color={colors.icon} strokeWidth={2.4} />
            <TextInput
              value={value}
              onChangeText={onChange}
              placeholder={t("mobile.agent.runtime.searchModels")}
              placeholderTextColor={colors.placeholder}
              accessibilityLabel={t("mobile.agent.runtime.searchModels")}
              autoCapitalize="none"
              autoCorrect={false}
              clearButtonMode="while-editing"
              returnKeyType="search"
              style={{ flex: 1, fontFamily: APP_FONT, fontSize: 17, color: colors.title, paddingVertical: 0 }}
            />
          </View>
        </PreviewGlass>
      </View>
    </KeyboardStickyView>
  );
}

/** The providers as chips, each with its mark; the open one is filled. Off while a search lists them all. */
function ProviderChips({
  providers,
  value,
  onChange,
}: {
  providers: readonly AgentProviderId[];
  value: AgentProviderId | null;
  onChange: (provider: AgentProviderId) => void;
}) {
  const colors = useCalmColors();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      className="-mx-4"
      contentContainerClassName="gap-2 px-4"
    >
      {providers.map((provider) => {
        const active = provider === value;
        return (
          <Pressable
            key={provider}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => {
              if (active) return;
              void haptics.selection();
              onChange(provider);
            }}
            className="flex-row items-center gap-1.5 rounded-full px-3.5"
            style={({ pressed }) => ({
              minHeight: 36,
              opacity: pressed ? 0.7 : 1,
              backgroundColor: active ? colors.strongFill : colors.softFill,
            })}
          >
            <ProviderMark provider={provider} size={15} color={active ? colors.pageBackground : undefined} />
            <Typography
              type="body-sm"
              numberOfLines={1}
              style={{ color: active ? colors.pageBackground : colors.title, fontWeight: "500" }}
            >
              {providerDisplayName(provider)}
            </Typography>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
