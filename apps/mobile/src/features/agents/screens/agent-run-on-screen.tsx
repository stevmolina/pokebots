import { AUTO_MACHINE_ID, isSafeIndependentServerUrl, type SessionMachine } from "@pokebots/contracts/ipc";
import { SESSION_RUNNER_NO_THREAD_LIMIT } from "@pokebots/contracts/team-protocol/session-runner-v2";
import type { MobileTranslate } from "@pokebots/i18n/mobile";
import { useQuery } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { Typography } from "heroui-native";
import Check from "lucide-react-native/icons/check";
import Laptop from "lucide-react-native/icons/laptop";
import Server from "lucide-react-native/icons/server";
import { Fragment, useRef, useState } from "react";
import { useCSSVariable } from "uniwind";
import {
  currentMachineId,
  isAutoPlacement,
  offeredMachines,
  runOnOf,
  workMoveText,
} from "@/features/agents/model/run-on";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { useQueuedTaskRunOn } from "@/features/chat/context/outbox-context";
import { draftMachineId, useDraftRunOn } from "@/features/chat/model/draft-run-on";
import { chooseDraftRunOn } from "@/features/chat/model/draft-thread-runtime";
import { isLocalSessionId, isUnstartedSession } from "@/features/chat/model/local-session";
import {
  SettingsContent,
  SettingsNote,
  SettingsRow,
  SettingsSection,
} from "@/features/settings/components/settings-content";
import { useMobileWorkspace } from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { showsOnline } from "@/features/workspace/model/server-status";
import { haptics } from "@/shared/lib/haptics";
import { useText } from "@/shared/lib/text";

/**
 * The Run on sheet: which machine runs the agent process of one session. `taskId` is a side thread, or
 * a new session that has not started; without it the sheet is for the agent's own chat.
 * The phone only chooses: the host moves the session, and a computer of the member runs it.
 */
/** Free memory and disk in gigabytes with one decimal. */
function formatFreeBytes(bytes: number): string {
  return `${(bytes / 1073741824).toFixed(1)} GB`;
}

/** The readiness and load lines under a machine. Undefined when it reported neither yet. */
function machineDescription(machine: SessionMachine, t: MobileTranslate): string | undefined {
  const lines: string[] = [];
  if (machine.readiness) {
    const { claude, codex, github } = machine.readiness;
    lines.push(
      [
        t(claude ? "mobile.agent.runOn.toolReady" : "mobile.agent.runOn.toolNotReady", { name: "Claude" }),
        t(codex ? "mobile.agent.runOn.toolReady" : "mobile.agent.runOn.toolNotReady", { name: "Codex" }),
        t(github ? "mobile.agent.runOn.toolReady" : "mobile.agent.runOn.toolNotReady", { name: "GitHub" }),
      ].join(" "),
    );
  }
  if (machine.load) {
    const parts: string[] = [];
    if (machine.load.cpuPercent !== null)
      parts.push(t("mobile.agent.runOn.cpu", { value: `${machine.load.cpuPercent}%` }));
    if (machine.load.memoryAvailableBytes !== null)
      parts.push(t("mobile.agent.runOn.memoryFree", { value: formatFreeBytes(machine.load.memoryAvailableBytes) }));
    if (machine.load.diskFreeBytes !== null)
      parts.push(t("mobile.agent.runOn.diskFree", { value: formatFreeBytes(machine.load.diskFreeBytes) }));
    const { runningThreads, maxThreads } = machine.load;
    parts.push(
      maxThreads >= SESSION_RUNNER_NO_THREAD_LIMIT
        ? t("mobile.agent.runOn.running", { count: runningThreads })
        : t("mobile.agent.runOn.threads", { running: runningThreads, max: maxThreads }),
    );
    lines.push(parts.join(" · "));
  }
  return lines.length > 0 ? lines.join("\n") : undefined;
}

/** A server or laptop mark for a runner. The home needs none: its name says where it runs. */
function MachineKindIcon({ machine, muted }: { machine: SessionMachine; muted: string }) {
  if (machine.machineKind === "server") return <Server size={18} color={muted} strokeWidth={1.5} />;
  if (machine.machineKind === "desktop") return <Laptop size={18} color={muted} strokeWidth={1.5} />;
  return null;
}

export function AgentRunOnScreen() {
  const { t, errorMessage } = useText();
  const accent = String(useCSSVariable("--pokebots-accent"));
  const muted = String(useCSSVariable("--pokebots-text-grouped-secondary"));
  const {
    agentId,
    serverId: serverParam,
    taskId,
  } = useLocalSearchParams<{
    agentId: string;
    serverId?: string;
    taskId?: string;
  }>();
  const workspace = useMobileWorkspace();
  const queryScope = useQueryScope();
  const serverId = serverParam ?? workspace.activeServer.id;
  const host = workspace.servers.find((candidate) => candidate.id === serverId);
  const available = showsOnline(host) && workspace.canChooseSessionMachine(serverId);
  const isDraft = isUnstartedSession(taskId);
  const supportsAuto = workspace.canAutoPlaceSession(serverId);
  const showAutoChoice = isDraft && supportsAuto;
  const session = taskId === undefined || taskId === "" ? null : taskId;
  const draftPick = useDraftRunOn(serverId, agentId, taskId);
  const queuedPick = useQueuedTaskRunOn(serverId, agentId, isDraft, isLocalSessionId(taskId) ? taskId : undefined);

  // Read again each time the sheet opens: a computer can come online or go offline at any time.
  const machines = useQuery({
    queryKey: queryKeys.sessionMachines(queryScope, serverId, agentId),
    queryFn: () => workspace.loadSessionMachines(agentId, serverId),
    enabled: available,
    refetchOnMount: "always",
    retry: false,
  });
  const placements = useQuery({
    queryKey: queryKeys.sessionPlacements(queryScope, serverId, agentId),
    queryFn: () => workspace.loadSessionPlacements(agentId, serverId),
    enabled: available && !isDraft,
    refetchOnMount: "always",
    retry: false,
  });
  const tasks = useQuery({
    queryKey: queryKeys.agentTasks(queryScope, serverId, agentId),
    queryFn: () => workspace.loadAgentTasks(agentId, serverId),
    enabled: available && session !== null && !isDraft,
    retry: false,
  });
  // A thread that runs a turn cannot move. The host refuses it too; this says why before the tap.
  const sessionState = isDraft ? undefined : tasks.data?.tasks.find((task) => task.id === session)?.state;
  const busy = session !== null && sessionState === "running";

  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const autoPicked = !isDraft && supportsAuto && isAutoPlacement(placements.data, session);
  const offered = offeredMachines(machines.data?.machines, showAutoChoice || autoPicked);
  const independent = (machines.data?.independentServers ?? []).filter(
    (server) => server.id !== "" && isSafeIndependentServerUrl(server.url),
  );
  const currentId = isDraft
    ? draftMachineId(draftPick ?? queuedPick, supportsAuto)
    : currentMachineId(placements.data, session);
  const nameOf = (machine: SessionMachine) => machine.name || t("mobile.agent.runOn.home");
  const byId = new Map(offered.map((machine) => [machine.id, machine] as const));

  async function choose(machine: SessionMachine): Promise<void> {
    if (machine.id === currentId || !machine.online || saving || pending.current) return;
    if (busy) {
      setResult(null);
      setError(t("mobile.agent.runOn.busy"));
      return;
    }
    if (isDraft) {
      void haptics.selection();
      chooseDraftRunOn(serverId, agentId, machine.id, taskId);
      return;
    }
    pending.current = true;
    void haptics.selection();
    setSaving(true);
    setError(null);
    setResult(null);
    try {
      const outcome = await workspace.updateSessionPlacement(
        { agentId, taskId: session, runOn: runOnOf(machine.id) },
        serverId,
      );
      const note = workMoveText(outcome, t);
      setResult([t("mobile.agent.runOn.moved", { machine: nameOf(machine) }), note].filter(Boolean).join(" "));
    } catch (cause) {
      // The host answers with its own reason, for example that a turn started in the meantime.
      const fallback = t("mobile.agent.runOn.error");
      const reason = errorMessage(cause, fallback);
      setError(reason === fallback ? fallback : `${fallback} ${reason}`);
      void haptics.notification("error");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return (
    <SettingsContent>
      {!available ? (
        <SettingsNote>{t("mobile.agent.runtime.unavailable")}</SettingsNote>
      ) : machines.isError || (!isDraft && placements.isError) ? (
        <SettingsSection>
          <SettingsRow
            disclosure={false}
            onPress={() => {
              if (machines.isError) void machines.refetch();
              if (!isDraft && placements.isError) void placements.refetch();
            }}
          >
            <Typography.Paragraph>{t("common.retry")}</Typography.Paragraph>
          </SettingsRow>
        </SettingsSection>
      ) : machines.isPending || (!isDraft && placements.isPending) ? (
        <SettingsNote>{t("common.loading")}</SettingsNote>
      ) : (
        <>
          {busy ? <SettingsNote>{t("mobile.agent.runOn.busy")}</SettingsNote> : null}
          {error ? <SettingsNote>{error}</SettingsNote> : null}
          {result ? <SettingsNote>{result}</SettingsNote> : null}
          {showAutoChoice || autoPicked || offered.length > 0 ? (
            <>
              {!isDraft ? <SettingsNote>{t("mobile.agent.runOn.note")}</SettingsNote> : null}
              <SettingsSection>
                {autoPicked && !byId.has(currentId) ? (
                  <SettingsRow
                    disclosure={false}
                    description={t("mobile.agent.runOn.removedSendTitle")}
                    trailing={<Check size={18} color={accent} strokeWidth={2} />}
                  >
                    <Typography.Paragraph>{t("mobile.agent.runOn.auto")}</Typography.Paragraph>
                  </SettingsRow>
                ) : null}
                {showAutoChoice ? (
                  <SettingsRow
                    checked={currentId === AUTO_MACHINE_ID}
                    disclosure={false}
                    description={t("mobile.agent.runOn.autoDescription")}
                    trailing={currentId === AUTO_MACHINE_ID ? <Check size={18} color={accent} strokeWidth={2} /> : null}
                    onPress={() => {
                      if (currentId === AUTO_MACHINE_ID) return;
                      void haptics.selection();
                      chooseDraftRunOn(serverId, agentId, AUTO_MACHINE_ID, taskId);
                    }}
                  >
                    <Typography.Paragraph>{t("mobile.agent.runOn.auto")}</Typography.Paragraph>
                  </SettingsRow>
                ) : null}
                {offered.map((machine) => {
                  const selected = machine.id === currentId;
                  // While the first message waits, Auto has not chosen yet and the host names no runner.
                  const pinned = selected && autoPicked && !(sessionState === "queued" && machine.kind === "home");
                  const description = [
                    pinned ? t("mobile.agent.runOn.autoPinned") : null,
                    selected && !machine.online ? t("mobile.agent.runOn.offline") : null,
                    machineDescription(machine, t),
                  ]
                    .filter(Boolean)
                    .join("\n");
                  const suggested =
                    selected && machine.busy === true && machine.suggestedMachineId
                      ? byId.get(machine.suggestedMachineId)
                      : undefined;
                  const target = suggested?.online && suggested.id !== machine.id ? suggested : undefined;
                  const suggestion = target
                    ? t("mobile.agent.runOn.busySuggest", { machine: nameOf(machine), target: nameOf(target) })
                    : null;
                  return (
                    <Fragment key={machine.id}>
                      <SettingsRow
                        checked={selected}
                        disclosure={false}
                        disabled={saving || !machine.online}
                        leading={<MachineKindIcon machine={machine} muted={muted} />}
                        description={description || undefined}
                        trailing={
                          selected ? (
                            <Check size={18} color={accent} strokeWidth={2} />
                          ) : !machine.online ? (
                            <Typography type="body-xs" className="text-grouped-secondary">
                              {t("mobile.agent.runOn.offline")}
                            </Typography>
                          ) : null
                        }
                        onPress={() => void choose(machine)}
                      >
                        <Typography.Paragraph numberOfLines={1}>
                          {pinned ? t("mobile.agent.runOn.autoMachine", { machine: nameOf(machine) }) : nameOf(machine)}
                        </Typography.Paragraph>
                      </SettingsRow>
                      {suggestion && target ? (
                        <SettingsRow
                          disclosure={false}
                          disabled={saving || busy || !target.online}
                          accessibilityLabel={suggestion}
                          onPress={() => void choose(target)}
                        >
                          <Typography.Paragraph type="body-xs" className="text-grouped-secondary">
                            {suggestion}
                          </Typography.Paragraph>
                        </SettingsRow>
                      ) : null}
                    </Fragment>
                  );
                })}
              </SettingsSection>
            </>
          ) : null}
          {independent.length > 0 ? (
            <>
              <SettingsSection>
                {independent.map((server) => {
                  const label = t("mobile.agent.runOn.openIndependent", { name: server.id });
                  return (
                    <SettingsRow
                      key={server.id}
                      disclosure
                      accessibilityLabel={label}
                      onPress={() =>
                        router.push({
                          pathname: "/independent",
                          params: { origin: server.url, agentId, ...(isDraft ? {} : { taskId: session ?? "main" }) },
                        })
                      }
                    >
                      <Typography.Paragraph numberOfLines={1}>{server.id}</Typography.Paragraph>
                    </SettingsRow>
                  );
                })}
              </SettingsSection>
              <SettingsNote>{t("mobile.agent.runOn.independentNote")}</SettingsNote>
            </>
          ) : null}
        </>
      )}
    </SettingsContent>
  );
}
