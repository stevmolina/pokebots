import type { HostUpdateSettingsChange, HostUpdateStatus, UpdateRestartMode } from "@pokebots/contracts/ipc";
import { releaseBuild } from "@pokebots/contracts/release-version";
import type { MobileTextKey } from "@pokebots/i18n/mobile";
import { updateAvailable } from "@pokebots/team-client/server-updates";
import { useLocalSearchParams } from "expo-router";
import { Spinner, Typography } from "heroui-native";
import { useEffect, useRef, useState } from "react";
import { Alert, View } from "react-native";
import { useCSSVariable, useUniwind } from "uniwind";
import { approvalTitle, ChatApprovalCard } from "@/features/chat/components/chat-approval-card";
import { playbackTime } from "@/features/chat/model/playback-time";
import {
  FINISHED_UPDATE_STEPS,
  ServerUpdateSteps,
  updateInstallRunning,
  updateStepStates,
} from "@/features/servers/components/server-update-steps";
import { useAgentAccessLevels } from "@/features/servers/model/use-server-roles";
import {
  readOnlyRelease,
  type ServerUpdateSnapshot,
  updateBlocked,
  updateRunning,
  useServerUpdate,
} from "@/features/servers/model/use-server-update";
import {
  SettingsContent,
  SettingsNote,
  SettingsRow,
  SettingsSection,
} from "@/features/settings/components/settings-content";
import { SettingsSwitch } from "@/features/settings/components/settings-controls";
import { useApprovalRequests } from "@/features/workspace/components/use-live-workspace";
import { useMobileWorkspace, useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { InactiveRequestError, type PendingApproval, sameApproval } from "@/features/workspace/model/pending-approvals";
import { haptics } from "@/shared/lib/haptics";
import { currentText, type MobileText, useText } from "@/shared/lib/text";

/** The restart blockers that the host reports, as the user reads them. */
const RESTART_REASON_KEYS: Record<string, MobileTextKey> = {
  "agent-turn": "mobile.server.update.reason.agentTurn",
  "queued-delivery": "mobile.server.update.reason.queuedDelivery",
  "drain-task": "mobile.server.update.reason.drainTask",
  "routine-run": "mobile.server.update.reason.routineRun",
  "channel-work": "mobile.server.update.reason.channelWork",
  "provider-process": "mobile.server.update.reason.providerProcess",
  "remote-desktop": "mobile.server.update.reason.remoteDesktop",
  "browser-view": "mobile.server.update.reason.browserView",
  "file-transfer": "mobile.server.update.reason.fileTransfer",
  "browser-control": "mobile.server.update.reason.browserControl",
  "update-operation": "mobile.server.update.reason.updateOperation",
  initialization: "mobile.server.update.reason.initialization",
  backup: "mobile.server.update.reason.backup",
};

/** How long the finished steps stay up after the host comes back, before the page settles. */
const FINISH_HOLD_MS = 4000;

const RELEASE_PATH_KEYS = {
  "host-manager": "mobile.server.update.path.hostManager",
  hosted: "mobile.server.update.path.hosted",
  system: "mobile.server.update.path.system",
  container: "mobile.server.update.path.container",
  manual: "mobile.server.update.path.manual",
  unavailable: "mobile.server.update.path.unavailable",
} as const satisfies Record<string, MobileTextKey>;

/**
 * Server settings > Updates: the Pokebots update of the server's host, as the Updates section of the
 * desktop Server Settings shows it. Owners and admins also choose the restart, cancel it and change
 * the automatic updates. A member can only ask for an update that waits for idle agents.
 */
export function ServerUpdatesScreen() {
  const text = useText();
  const { t, errorMessage } = text;
  const { theme } = useUniwind();
  const accent = String(useCSSVariable("--pokebots-accent"));
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const { servers, agents, liveState } = useMobileWorkspace();
  const agentAccess = useAgentAccessLevels(serverId);
  function visibleApproval(approval: PendingApproval) {
    const level = agentAccess.level(approval.agentId);
    return !agentAccess.limited || (level !== null && level !== "none");
  }
  const approvals = useApprovalRequests(serverId).filter(visibleApproval);
  const {
    checkServerUpdate,
    startServerUpdate,
    cancelServerUpdate,
    setServerUpdateSettings,
    setServerProviderUpdates,
    checkServerRelease,
  } = useMobileWorkspaceActions();
  const { access, query, show } = useServerUpdate(serverId, { poll: true });
  const [busy, setBusy] = useState<"check" | "start" | "cancel" | "settings" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const name = servers.find((server) => server.id === serverId)?.name ?? "";
  const online = servers.some((server) => server.id === serverId && server.state === "online");
  const snapshot = query.data;
  // The steps of the update that runs now, and the finished row that stays a moment after it lands.
  const [finished, setFinished] = useState(false);
  const startVersion = useRef<string | null>(null);
  const finishTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const current = snapshot?.status;
    if (!current) return;
    if (updateInstallRunning(current)) {
      // The run remembers the version it started from, so its end can tell success from a cancel.
      startVersion.current ??= current.currentVersion;
      if (finishTimer.current !== null) {
        clearTimeout(finishTimer.current);
        finishTimer.current = null;
        setFinished(false);
      }
      return;
    }
    const start = startVersion.current;
    startVersion.current = null;
    if (start === null || finishTimer.current !== null) return;
    // The host answers again on a version that differs from the one the run started from: the
    // update landed. A cancel or a failed install keeps the old version, so the steps just leave.
    if (current.currentVersion !== start && current.errorCode === null) {
      setFinished(true);
      finishTimer.current = setTimeout(() => {
        finishTimer.current = null;
        setFinished(false);
      }, FINISH_HOLD_MS);
    }
  }, [snapshot]);
  // Leaving the page stops the timer of the finished row.
  useEffect(
    () => () => {
      if (finishTimer.current !== null) clearTimeout(finishTimer.current);
    },
    [],
  );
  // A host that restarts into the update goes offline. The page keeps its last status until it is back.
  if (!snapshot)
    return (
      <SettingsContent>
        <SettingsNote>
          {!access
            ? t("mobile.server.update.unavailable")
            : query.isError
              ? errorMessage(query.error, t("mobile.server.update.loadFailed", { name }))
              : t("mobile.server.update.loading")}
        </SettingsNote>
      </SettingsContent>
    );
  const { status } = snapshot;
  const release = readOnlyRelease(snapshot);
  const blocked = updateBlocked(status);
  const admin = access === "admin";
  const loadFailed = query.isError;
  // A host that restarts into the update cannot answer. The footer keeps the restart text.
  const showLoadFailure = loadFailed && !updateRunning(status);
  const disabled = !access || busy !== null || loadFailed || blocked;
  const checkDisabled = !access || busy !== null || loadFailed || (release ? release.phase === "unavailable" : blocked);
  const checking = busy === "check" || status.phase === "checking" || release?.phase === "checking";
  const actionsShown = status.phase !== "installing" && !status.restart;
  const run = updateInstallRunning(status);
  const waiting = status.restart?.mode === "when-idle";
  const showApprovals =
    online &&
    access &&
    !blocked &&
    status.phase !== "installing" &&
    (waiting || (actionsShown && updateAvailable(status)));

  async function act(key: NonNullable<typeof busy>, call: () => Promise<Partial<ServerUpdateSnapshot>>) {
    if (busy) return;
    setBusy(key);
    setError(null);
    try {
      await show(await call());
      void haptics.notification("success");
    } catch (cause) {
      void haptics.notification("error");
      const current = currentText();
      setError(current.errorMessage(cause, current.t("mobile.server.update.actionFailed")));
    } finally {
      setBusy(null);
    }
  }

  function check() {
    if (!access) return;
    void act("check", async () => {
      // The release check leaves the update status as it is. The page reads it again while the check runs.
      return release
        ? { release: await checkServerRelease(serverId) }
        : { status: await checkServerUpdate(serverId, access) };
    });
  }

  function start(restart: UpdateRestartMode) {
    if (!access) return;
    void act("start", async () => ({ status: await startServerUpdate(serverId, access, restart) }));
  }

  function changeSettings(settings: HostUpdateSettingsChange) {
    void act("settings", async () => ({ status: await setServerUpdateSettings(settings, serverId) }));
  }

  function changeProviders(autoUpdateProviders: boolean) {
    void act("settings", async () => ({ providers: await setServerProviderUpdates(autoUpdateProviders, serverId) }));
  }

  function offerUpdate() {
    void haptics.notification("warning");
    const version = status.availableVersion ?? status.currentVersion;
    const description = t(
      status.phase === "ready"
        ? "mobile.server.update.dialog.offerReadyDescription"
        : "mobile.server.update.dialog.offerDescription",
      { name, current: status.currentVersion },
    );
    const preflight = liveState.get().approvalRequests[serverId]?.some(visibleApproval)
      ? t("mobile.server.update.dialog.approvalPreflight")
      : "";
    Alert.alert(
      t("mobile.server.update.dialog.offerTitle", { name, version }),
      [description, admin ? "" : t("mobile.server.update.dialog.waitIdleDescription"), preflight]
        .filter(Boolean)
        .join(" "),
      [
        { text: t("common.cancel"), style: "cancel" },
        ...(admin
          ? [
              { text: t("mobile.server.update.dialog.restartWhenIdle"), onPress: () => start("when-idle") },
              { text: t("mobile.server.update.dialog.updateNow"), onPress: () => start("now") },
            ]
          : [{ text: t("mobile.server.update.start"), onPress: () => start("when-idle") }]),
      ],
    );
  }

  const notice = blockedNotice(text, snapshot, name);
  return (
    <SettingsContent>
      {notice ? (
        <SettingsSection>
          <SettingsRow supportingText={notice.description}>
            <Typography.Paragraph>{notice.title}</Typography.Paragraph>
          </SettingsRow>
        </SettingsSection>
      ) : null}
      {run || finished ? (
        <SettingsSection>
          <View className="px-2 py-5">
            <ServerUpdateSteps states={finished ? FINISHED_UPDATE_STEPS : updateStepStates(status, online)} />
          </View>
        </SettingsSection>
      ) : null}
      {showApprovals
        ? approvals.map((approval) => (
            <UpdateApproval
              key={JSON.stringify([
                serverId,
                approval.agentId,
                approval.turnId,
                approval.requestId,
                approval.firstSeenAt,
              ])}
              approval={approval}
              serverId={serverId}
              serverName={name}
              agentName={
                agents.find((agent) => agent.serverId === serverId && agent.id === approval.agentId)?.name ??
                t("mobile.chat.exchange.unknownAgent")
              }
              viewOnly={agentAccess.level(approval.agentId) === "view"}
              waiting={waiting}
              disabled={disabled}
            />
          ))
        : null}
      <SettingsSection
        title={t("mobile.server.update.hostTitle", { name })}
        footer={
          error ??
          (showLoadFailure
            ? errorMessage(query.error, t("mobile.server.update.loadFailed", { name }))
            : statusMessage(text, snapshot, name))
        }
      >
        <SettingsRow disclosure={false} trailing={updateRunning(status) ? <Spinner size="sm" color={accent} /> : null}>
          <Typography.Paragraph>
            {t("mobile.server.update.version", { version: status.currentVersion })}
          </Typography.Paragraph>
        </SettingsRow>
        {actionsShown ? (
          <SettingsRow disclosure={false} disabled={checkDisabled || checking} onPress={check}>
            <Typography.Paragraph className="text-accent">
              {checking ? t("mobile.server.update.status.checking") : t("mobile.server.update.check")}
            </Typography.Paragraph>
          </SettingsRow>
        ) : null}
        {actionsShown && !blocked ? (
          <SettingsRow
            disclosure={false}
            // Only a relaunch of the host recovers from a failed install.
            disabled={disabled || !status.availableVersion || status.errorCode === "install_failed"}
            onPress={offerUpdate}
          >
            <Typography.Paragraph className="text-accent">{t("mobile.server.update.start")}</Typography.Paragraph>
          </SettingsRow>
        ) : null}
      </SettingsSection>
      {status.restart ? (
        <SettingsSection
          title={t(
            status.restart.mode === "now"
              ? "mobile.server.update.scheduledNowTitle"
              : "mobile.server.update.scheduledTitle",
            { name },
          )}
          footer={restartMessage(text, status, name, Boolean(showApprovals && approvals.length))}
        >
          {admin && status.phase !== "installing" ? (
            <>
              {status.restart.mode === "when-idle" ? (
                <SettingsRow disclosure={false} disabled={disabled} onPress={() => start("now")}>
                  <Typography.Paragraph className="text-accent">
                    {t("mobile.server.update.restartNow")}
                  </Typography.Paragraph>
                </SettingsRow>
              ) : null}
              <SettingsRow
                disclosure={false}
                disabled={!access || busy !== null}
                onPress={() => void act("cancel", async () => ({ status: await cancelServerUpdate(serverId) }))}
              >
                <Typography.Paragraph className="text-danger-text">
                  {t("mobile.server.update.cancel")}
                </Typography.Paragraph>
              </SettingsRow>
            </>
          ) : (
            <SettingsRow disclosure={false} trailing={<Spinner size="sm" color={accent} />}>
              <Typography.Paragraph>
                {status.phase === "installing"
                  ? t("mobile.server.update.restarting")
                  : t("mobile.server.update.version", { version: status.availableVersion ?? status.currentVersion })}
              </Typography.Paragraph>
            </SettingsRow>
          )}
        </SettingsSection>
      ) : null}
      {admin && !blocked ? (
        <>
          <SettingsSection footer={t("mobile.server.update.autoDownloadDescription", { name })}>
            <SettingsRow>
              <SettingsSwitch
                value={status.autoDownload}
                disabled={disabled}
                label={t("mobile.server.update.autoDownloadTitle")}
                dark={theme === "dark"}
                onValueChange={(autoDownload) => changeSettings({ autoDownload })}
              />
            </SettingsRow>
          </SettingsSection>
          <SettingsSection footer={t("mobile.server.update.autoInstallDescription", { name })}>
            <SettingsRow>
              <SettingsSwitch
                value={status.autoInstall}
                disabled={disabled}
                label={t("mobile.server.update.autoInstallTitle")}
                dark={theme === "dark"}
                onValueChange={(autoInstall) => changeSettings({ autoInstall })}
              />
            </SettingsRow>
          </SettingsSection>
        </>
      ) : null}
      {admin && snapshot.providers && status.remoteUpdates !== "disabled" ? (
        // The provider CLIs are the host's own downloads, also when a Host Manager installs the app.
        <SettingsSection footer={t("mobile.server.update.autoProvidersDescription")}>
          <SettingsRow>
            <SettingsSwitch
              value={snapshot.providers.autoUpdateProviders}
              disabled={!access || busy !== null || loadFailed}
              label={t("mobile.server.update.autoProvidersTitle")}
              dark={theme === "dark"}
              onValueChange={changeProviders}
            />
          </SettingsRow>
        </SettingsSection>
      ) : null}
    </SettingsContent>
  );
}

/** Review a request in place, including requests from side threads and channels. */
function UpdateApproval({
  approval,
  serverId,
  serverName,
  agentName,
  waiting,
  viewOnly,
  disabled,
}: {
  approval: PendingApproval;
  serverId: string;
  serverName: string;
  agentName: string;
  waiting: boolean;
  viewOnly: boolean;
  disabled: boolean;
}) {
  const { t, format, sourceText, errorMessage } = useText();
  const { liveState, readWholeApproval, readsWholeApprovals, respondToApproval } = useMobileWorkspaceActions();
  const [open, setOpen] = useState(false);
  const [denying, setDenying] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const elapsed = Math.max(0, now - (approval.firstSeenAt ?? now));
  const title = t("mobile.server.update.dialog.approvalWait", {
    name: agentName,
    time: playbackTime(Math.floor(elapsed / 1000), format),
  });
  const detail = approval.reason ? sourceText(approval.reason) : approvalTitle(approval, t);
  const canAnswer = !viewOnly && !disabled && !denying;

  const mayContinue = useRef(false);
  useEffect(() => {
    mayContinue.current = waiting && canAnswer;
    return () => {
      mayContinue.current = false;
    };
  }, [waiting, canAnswer]);

  async function respond(decision: "accept" | "decline") {
    // A confirmation can outlive the turn. A restarted provider may reuse the same request ID.
    const current = liveState
      .get()
      .approvalRequests[serverId]?.find((item) => String(item.requestId) === String(approval.requestId));
    if (!current || !sameApproval(current, approval) || current.firstSeenAt !== approval.firstSeenAt)
      throw new InactiveRequestError(t("mobile.workspace.error.approvalInactive"));
    await respondToApproval(serverId, { requestId: approval.requestId, decision });
  }

  function confirmDeny() {
    Alert.alert(title, detail, [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("mobile.server.update.dialog.declineApproval"),
        style: "destructive",
        onPress: () => {
          if (!mayContinue.current) return;
          setDenying(true);
          // The server already scheduled this restart. It will check for other work again.
          void respond("decline")
            .catch((cause: unknown) => {
              Alert.alert(
                t("mobile.server.update.actionFailed"),
                errorMessage(cause, t("mobile.workspace.error.approvalInactive")),
              );
            })
            .finally(() => setDenying(false));
        },
      },
    ]);
  }

  return (
    <SettingsSection title={title}>
      {open ? (
        <ChatApprovalCard
          approval={approval}
          serverName={serverName}
          agentName={agentName}
          showAgentName={false}
          canAnswer={canAnswer}
          readsWhole={readsWholeApprovals(serverId)}
          loadWhole={() => readWholeApproval(serverId, approval)}
          respond={respond}
        />
      ) : (
        <SettingsRow supportingText={detail} onPress={() => setOpen(true)}>
          <Typography.Paragraph className="text-accent">
            {t("mobile.server.update.dialog.openApproval")}
          </Typography.Paragraph>
        </SettingsRow>
      )}
      {!open && waiting && !viewOnly && elapsed >= 15 * 60_000 ? (
        <SettingsRow disclosure={false} disabled={!canAnswer} onPress={confirmDeny}>
          <Typography.Paragraph className="text-danger-text">
            {t("mobile.server.update.dialog.declineApproval")}
          </Typography.Paragraph>
        </SettingsRow>
      ) : null}
    </SettingsSection>
  );
}

/** Why no action can run here, and what the host administrator can do instead. */
function blockedNotice(
  { t }: MobileText,
  snapshot: ServerUpdateSnapshot,
  name: string,
): { title: string; description: string } | null {
  const release = readOnlyRelease(snapshot);
  const { status } = snapshot;
  if (release && release.method !== "self-update")
    return { title: t("mobile.server.update.externalTitle"), description: t(RELEASE_PATH_KEYS[release.method]) };
  if (status.remoteUpdates === "disabled")
    return {
      title: t("mobile.server.update.disabledTitle"),
      description: t("mobile.server.update.disabledDescription", { name }),
    };
  if (status.remoteUpdates === "managed")
    return {
      title: t("mobile.server.update.managedTitle"),
      description: t("mobile.server.update.managedDescription", { name }),
    };
  if (status.phase === "unsupported")
    return {
      title: t("mobile.server.update.unsupportedTitle", { name }),
      description: t("mobile.server.update.unsupportedDescription", { name }),
    };
  return null;
}

function statusMessage({ t, format }: MobileText, snapshot: ServerUpdateSnapshot, name: string): string {
  const { status } = snapshot;
  const checked = readOnlyRelease(snapshot);
  // A Pokebots server image names its build in the version ("0.73.0+5dfb288b7"): all its images have one version.
  const value = status.availableVersion ?? status.currentVersion;
  const valueBuild = releaseBuild(value);
  const version = valueBuild ? t("mobile.server.update.build", { build: valueBuild }) : value;
  const build = status.availableVersion ? releaseBuild(status.availableVersion) : null;
  if (checked && !updateRunning(status) && status.phase !== "ready" && status.errorCode !== "install_failed") {
    switch (checked.phase) {
      case "checking":
        return t("mobile.server.update.status.checking");
      case "available":
        return t("mobile.server.update.status.available", { version: checked.latestVersion ?? "" });
      case "up-to-date":
        return t("mobile.server.update.status.upToDate", { name });
      case "error":
        return t("mobile.server.update.releaseCheckFailed", { name });
      case "unavailable":
        return t("mobile.server.update.releaseUnavailable");
      default:
        return t("mobile.server.update.status.idle");
    }
  }
  if (status.phase === "unsupported") return t("mobile.server.update.releaseUnavailable");
  if (status.errorCode === "install_failed") return t("mobile.server.update.status.installFailed", { name });
  switch (status.phase) {
    case "checking":
      return t("mobile.server.update.status.checking");
    case "available":
      return build
        ? t("mobile.server.update.status.availableBuild", { build })
        : t("mobile.server.update.status.available", { version });
    case "downloading":
      return status.progress === null
        ? t("mobile.server.update.status.downloadingUnknown", { version })
        : t("mobile.server.update.status.downloading", { version, progress: format.percent(status.progress / 100) });
    case "ready":
      return build
        ? t("mobile.server.update.status.readyBuild", { build })
        : t("mobile.server.update.status.ready", { version });
    case "installing":
      return t("mobile.server.update.status.installing", { name });
    case "up-to-date":
      return t("mobile.server.update.status.upToDate", { name });
    case "error":
      return status.errorCode === "download_failed"
        ? t("mobile.server.update.status.downloadFailed", { name })
        : t("mobile.server.update.status.checkFailed", { name });
    default:
      return t("mobile.server.update.status.idle");
  }
}

/** Who asked for the restart, and the work that it waits for. */
function restartMessage(
  { t, format }: MobileText,
  status: HostUpdateStatus,
  name: string,
  hasApproval: boolean,
): string {
  const restart = status.restart;
  if (!restart) return "";
  const origin =
    restart.requestedBy === null
      ? t("mobile.server.update.automatic", { name })
      : t("mobile.server.update.requestedBy", { member: restart.requestedBy });
  const reasonsToShow = hasApproval
    ? restart.waitingFor.filter((reason) => reason !== "queued-delivery")
    : restart.waitingFor;
  if (reasonsToShow.length === 0) return origin;
  const reasons = format.list(
    reasonsToShow.map((reason) => t(RESTART_REASON_KEYS[reason] ?? "mobile.server.update.reason.other")),
  );
  return `${origin} ${t("mobile.server.update.waitingFor", { reasons })}`;
}
