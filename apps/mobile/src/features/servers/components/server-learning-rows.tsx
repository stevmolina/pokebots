import {
  HOME_AGENT_RULE_FILES,
  isSkillLearningMode,
  RESPONSE_STYLES,
  type ResponseStyle,
  THREAD_AUTO_ARCHIVE_IDLE_DAYS,
} from "@pokebots/contracts/ipc";
import { type QueryKey, useQuery, useQueryClient } from "@tanstack/react-query";
import { Typography } from "heroui-native";
import Archive from "lucide-react-native/icons/archive";
import BookOpen from "lucide-react-native/icons/book-open";
import Brain from "lucide-react-native/icons/brain";
import BrainCircuit from "lucide-react-native/icons/brain-circuit";
import BrainCog from "lucide-react-native/icons/brain-cog";
import Smile from "lucide-react-native/icons/face-slightly-smiling";
import GitPullRequest from "lucide-react-native/icons/git-pull-request";
import MousePointerClick from "lucide-react-native/icons/mouse-pointer-click";
import { useState } from "react";
import { useUniwind } from "uniwind";
import { useQueryScope } from "@/features/auth/context/mobile-session-context";
import { RESPONSE_STYLE_LABEL_KEYS, useServerPersonality } from "@/features/servers/model/use-server-personality";
import { SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { SettingsPicker, SettingsSwitch } from "@/features/settings/components/settings-controls";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import { useMobileWorkspaceActions } from "@/features/workspace/context/mobile-workspace-context";
import { queryKeys } from "@/features/workspace/model/query-keys";
import { haptics } from "@/shared/lib/haptics";
import { type MobileText, useText } from "@/shared/lib/text";

/**
 * Reads one host setting and saves a change. Each setting is a group of one row; the load or save
 * error shows in place of its description under the group, as the desktop does.
 */
function useHostSetting<T>(key: QueryKey, load: () => Promise<T>, loadFailed: string, saveFailed: string) {
  const { errorMessage } = useText();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: key, retry: false, staleTime: 0, gcTime: 0, queryFn: load });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  function save(operation: () => Promise<T>) {
    if (saving) return;
    void haptics.selection();
    setSaving(true);
    setSaveError(null);
    operation()
      .then(async (saved) => {
        await queryClient.cancelQueries({ queryKey: key, exact: true });
        queryClient.setQueryData(key, saved);
        void haptics.notification("success");
      })
      .catch((cause: unknown) => {
        void haptics.notification("error");
        setSaveError(errorMessage(cause, saveFailed));
      })
      .finally(() => setSaving(false));
  }

  const error = saveError ?? (query.isError ? errorMessage(query.error, loadFailed) : null);
  return { value: query.data, saving, error, save };
}

/**
 * How the agents of the server talk while they work (`host-personality-v1`). Natural agents send short
 * updates and the chat shows them; Classic agents answer once. The change applies from the next turn
 * of each agent.
 */
export function ServerPersonalityRow({ serverId }: { serverId: string }) {
  const { t, errorMessage } = useText();
  const { theme } = useUniwind();
  const { query, save } = useServerPersonality(serverId);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const current = query.data?.responseStyle;

  function choose(style: ResponseStyle) {
    if (saving || style === current) return;
    void haptics.selection();
    setSaving(true);
    setSaveError(null);
    save({ responseStyle: style })
      .then(() => void haptics.notification("success"))
      .catch((cause: unknown) => {
        void haptics.notification("error");
        setSaveError(errorMessage(cause, t("mobile.server.settings.personalitySaveFailed")));
      })
      .finally(() => setSaving(false));
  }

  const error =
    saveError ?? (query.isError ? errorMessage(query.error, t("mobile.server.settings.personalityLoadFailed")) : null);
  return (
    <SettingsSection footer={error ?? t("mobile.server.settings.responseStyleDescription")}>
      <SettingsRow
        leading={<RowIcon icon={Smile} />}
        disclosure={false}
        trailing={
          current ? (
            <SettingsPicker
              value={current}
              options={RESPONSE_STYLES.map((style) => ({ value: style, label: t(RESPONSE_STYLE_LABEL_KEYS[style]) }))}
              enabled={!saving}
              dark={theme === "dark"}
              label={t("mobile.server.route.personality")}
              onChange={choose}
            />
          ) : null
        }
      >
        <Typography.Paragraph>{t("mobile.server.route.personality")}</Typography.Paragraph>
      </SettingsRow>
    </SettingsSection>
  );
}

/** A host that no longer permits its saved value still shows it. */
function withSaved<T>(saved: T, choices: readonly T[]): readonly T[] {
  return choices.includes(saved) ? choices : [saved, ...choices];
}

/** How many memories each agent of the server can keep (`agent-memory-limit-v1`). The values come from the host. */
export function ServerMemoryLimitRow({ serverId }: { serverId: string }) {
  const { t } = useText();
  const { theme } = useUniwind();
  const { loadAgentMemoryLimit, setAgentMemoryLimit } = useMobileWorkspaceActions();
  const setting = useHostSetting(
    queryKeys.agentMemoryLimit(useQueryScope(), serverId),
    () => loadAgentMemoryLimit(serverId),
    t("mobile.server.settings.memoryLimitLoadFailed"),
    t("mobile.server.settings.memoryLimitSaveFailed"),
  );
  const current = setting.value;
  return (
    <SettingsSection footer={setting.error ?? t("mobile.server.settings.memoryLimitDescription")}>
      <SettingsRow
        leading={<RowIcon icon={Brain} />}
        disclosure={false}
        trailing={
          current ? (
            <SettingsPicker
              value={current.limit}
              options={withSaved(current.limit, current.choices).map((choice) => ({
                value: choice,
                label: String(choice),
              }))}
              enabled={!setting.saving}
              dark={theme === "dark"}
              label={t("mobile.server.settings.memoryLimit")}
              onChange={(limit) => {
                if (limit !== current.limit) setting.save(() => setAgentMemoryLimit(limit, serverId));
              }}
            />
          ) : null
        }
      >
        <Typography.Paragraph>{t("mobile.server.settings.memoryLimit")}</Typography.Paragraph>
      </SettingsRow>
    </SettingsSection>
  );
}

/**
 * How many completed turns of one conversation pass between two background memory reviews of the
 * server's agents, or Off (`memory-review-v1`). The values come from the host.
 */
export function ServerMemoryReviewRow({ serverId }: { serverId: string }) {
  const { t } = useText();
  const { theme } = useUniwind();
  const { loadMemoryReview, setMemoryReview } = useMobileWorkspaceActions();
  const setting = useHostSetting(
    queryKeys.memoryReview(useQueryScope(), serverId),
    () => loadMemoryReview(serverId),
    t("mobile.server.settings.memoryReviewLoadFailed"),
    t("mobile.server.settings.learningSaveFailed"),
  );
  const current = setting.value;
  const label = (interval: number) =>
    interval === 0
      ? t("mobile.server.settings.memoryReviewOff")
      : t("mobile.server.settings.memoryReviewTurns", { count: interval });
  return (
    <SettingsSection footer={setting.error ?? t("mobile.server.settings.memoryReviewDescription")}>
      <SettingsRow
        leading={<RowIcon icon={BrainCog} />}
        disclosure={false}
        trailing={
          current ? (
            <SettingsPicker
              value={current.interval}
              options={withSaved(current.interval, current.choices).map((choice) => ({
                value: choice,
                label: label(choice),
              }))}
              enabled={!setting.saving}
              dark={theme === "dark"}
              label={t("mobile.server.settings.memoryReview")}
              onChange={(interval) => {
                if (interval !== current.interval) setting.save(() => setMemoryReview(interval, serverId));
              }}
            />
          ) : null
        }
      >
        <Typography.Paragraph>{t("mobile.server.settings.memoryReview")}</Typography.Paragraph>
      </SettingsRow>
    </SettingsSection>
  );
}

/** A newer host can send a mode that this app does not know; the row shows the raw value. */
function skillLearningLabel(mode: string, t: MobileText["t"]): string {
  if (!isSkillLearningMode(mode)) return mode;
  if (mode === "automatic") return t("mobile.server.settings.skillLearningAutomatic");
  if (mode === "ask") return t("mobile.server.settings.skillLearningAsk");
  return t("mobile.server.settings.skillLearningOff");
}

/**
 * What the background memory reviews of the server's agents do when a chat teaches a skill
 * (`skill-learning-v1`). The values come from the host.
 */
export function ServerSkillLearningRow({ serverId }: { serverId: string }) {
  const { t } = useText();
  const { theme } = useUniwind();
  const { loadSkillLearning, setSkillLearning } = useMobileWorkspaceActions();
  const setting = useHostSetting(
    queryKeys.skillLearning(useQueryScope(), serverId),
    () => loadSkillLearning(serverId),
    t("mobile.server.settings.skillLearningLoadFailed"),
    t("mobile.server.settings.learningSaveFailed"),
  );
  const current = setting.value;
  return (
    <SettingsSection footer={setting.error ?? t("mobile.server.settings.skillLearningDescription")}>
      <SettingsRow
        leading={<RowIcon icon={BookOpen} />}
        disclosure={false}
        trailing={
          current ? (
            <SettingsPicker
              value={current.mode}
              options={withSaved(current.mode, current.choices).map((choice) => ({
                value: choice,
                label: skillLearningLabel(choice, t),
              }))}
              enabled={!setting.saving}
              dark={theme === "dark"}
              label={t("mobile.server.settings.skillLearning")}
              onChange={(mode) => {
                if (mode !== current.mode) setting.save(() => setSkillLearning(mode, serverId));
              }}
            />
          ) : null
        }
      >
        <Typography.Paragraph>{t("mobile.server.settings.skillLearning")}</Typography.Paragraph>
      </SettingsRow>
    </SettingsSection>
  );
}

/**
 * "Learn from my browsing" (`browsing-memory-v1`): while a person holds an agent's tab, the host
 * records the pages and the controls they use, and the memory review learns how those sites work.
 * Off deletes what the host recorded.
 */
export function ServerBrowsingMemoryRow({ serverId }: { serverId: string }) {
  const { t } = useText();
  const { theme } = useUniwind();
  const { loadBrowsingMemory, setBrowsingMemory } = useMobileWorkspaceActions();
  const setting = useHostSetting(
    queryKeys.browsingMemory(useQueryScope(), serverId),
    () => loadBrowsingMemory(serverId),
    t("mobile.server.settings.browsingMemoryLoadFailed"),
    t("mobile.server.settings.learningSaveFailed"),
  );
  const current = setting.value;
  return (
    <SettingsSection footer={setting.error ?? t("mobile.server.settings.browsingMemoryDescription")}>
      <SettingsRow leading={<RowIcon icon={MousePointerClick} />}>
        <SettingsSwitch
          value={current?.enabled ?? false}
          disabled={!current || setting.saving}
          label={t("mobile.server.settings.browsingMemory")}
          dark={theme === "dark"}
          onValueChange={(enabled) => {
            if (current && enabled !== current.enabled) setting.save(() => setBrowsingMemory(enabled, serverId));
          }}
        />
      </SettingsRow>
    </SettingsSection>
  );
}

export function ServerHomeAgentRulesRows({ serverId }: { serverId: string }) {
  const { t } = useText();
  const { theme } = useUniwind();
  const { loadHomeAgentRules, setHomeAgentRules } = useMobileWorkspaceActions();
  const setting = useHostSetting(
    queryKeys.homeAgentRules(useQueryScope(), serverId),
    () => loadHomeAgentRules(serverId),
    t("mobile.server.settings.homeAgentRulesLoadFailed"),
    t("mobile.server.settings.homeAgentRulesSaveFailed"),
  );
  const current = setting.value;
  const enableLabel = t("mobile.server.settings.homeAgentRulesEnable");
  return (
    <SettingsSection
      title={t("mobile.server.settings.homeAgentRules")}
      footer={setting.error ?? t("mobile.server.settings.homeAgentRulesDescription")}
    >
      <SettingsRow>
        <SettingsSwitch
          value={current?.enabled ?? false}
          disabled={!current || setting.saving}
          label={enableLabel}
          dark={theme === "dark"}
          onValueChange={(enabled) => {
            if (current && enabled !== current.enabled)
              setting.save(() => setHomeAgentRules({ enabled, files: current.files }, serverId));
          }}
        />
      </SettingsRow>
      {current
        ? HOME_AGENT_RULE_FILES.map((file) => {
            const available = current.availableFiles.includes(file);
            const selected = current.files.includes(file);
            return (
              <SettingsRow key={file}>
                <SettingsSwitch
                  value={selected}
                  disabled={setting.saving || (!available && !selected)}
                  label={available ? file : t("mobile.server.settings.homeAgentRulesMissing", { file })}
                  dark={theme === "dark"}
                  onValueChange={(include) => {
                    const files = include ? [...current.files, file] : current.files.filter((name) => name !== file);
                    setting.save(() => setHomeAgentRules({ enabled: current.enabled, files }, serverId));
                  }}
                />
              </SettingsRow>
            );
          })
        : null}
    </SettingsSection>
  );
}

/**
 * When the host archives the side threads of its agents by itself (`thread-auto-archive-v1`): after an
 * idle time, and when the GitHub pull requests that a thread links are merged or closed. An owner or
 * admin changes it; the host checks the role again.
 */
export function ServerThreadAutoArchiveRows({ serverId }: { serverId: string }) {
  const { t } = useText();
  const { theme } = useUniwind();
  const { loadThreadAutoArchive, setThreadAutoArchive } = useMobileWorkspaceActions();
  const setting = useHostSetting(
    queryKeys.threadAutoArchive(useQueryScope(), serverId),
    () => loadThreadAutoArchive(serverId),
    t("mobile.server.settings.threadAutoArchiveLoadFailed"),
    t("mobile.server.settings.threadAutoArchiveSaveFailed"),
  );
  const current = setting.value;
  return (
    <SettingsSection
      title={t("mobile.server.settings.threadAutoArchive")}
      footer={setting.error ?? t("mobile.server.settings.threadAutoArchiveDescription")}
    >
      <SettingsRow
        leading={<RowIcon icon={Archive} />}
        disclosure={false}
        trailing={
          current ? (
            <SettingsPicker
              value={current.idleDays}
              options={THREAD_AUTO_ARCHIVE_IDLE_DAYS.map((days) => ({
                value: days,
                label:
                  days === 0
                    ? t("mobile.server.settings.threadAutoArchiveIdleOff")
                    : t("mobile.server.settings.threadAutoArchiveIdleDays", { count: days }),
              }))}
              enabled={!setting.saving}
              dark={theme === "dark"}
              label={t("mobile.server.settings.threadAutoArchiveIdle")}
              onChange={(idleDays) => {
                if (idleDays !== current.idleDays)
                  setting.save(() => setThreadAutoArchive({ ...current, idleDays }, serverId));
              }}
            />
          ) : null
        }
      >
        <Typography.Paragraph>{t("mobile.server.settings.threadAutoArchiveIdle")}</Typography.Paragraph>
      </SettingsRow>
      <SettingsRow leading={<RowIcon icon={GitPullRequest} />}>
        <SettingsSwitch
          value={current?.mergedPullRequests ?? false}
          disabled={!current || setting.saving}
          label={t("mobile.server.settings.threadAutoArchivePullRequests")}
          dark={theme === "dark"}
          onValueChange={(mergedPullRequests) => {
            if (current && mergedPullRequests !== current.mergedPullRequests)
              setting.save(() => setThreadAutoArchive({ ...current, mergedPullRequests }, serverId));
          }}
        />
      </SettingsRow>
    </SettingsSection>
  );
}

/**
 * "Start chats with brain context" (`brain-context-v1`): before the first message of a new chat, the
 * host asks the Second Brain connection of an agent what it knows about that message and adds the
 * answer to that turn. It does nothing while no Second Brain connection is on for the agent. An
 * owner or admin changes it; the host checks the role again.
 */
export function ServerBrainContextRow({ serverId }: { serverId: string }) {
  const { t } = useText();
  const { theme } = useUniwind();
  const { loadBrainContext, setBrainContext } = useMobileWorkspaceActions();
  const setting = useHostSetting(
    queryKeys.brainContext(useQueryScope(), serverId),
    () => loadBrainContext(serverId),
    t("mobile.server.settings.brainContextLoadFailed"),
    t("mobile.server.settings.learningSaveFailed"),
  );
  const current = setting.value;
  return (
    <SettingsSection
      title={t("mobile.server.settings.brainContext")}
      footer={setting.error ?? t("mobile.server.settings.brainContextDescription")}
    >
      <SettingsRow leading={<RowIcon icon={BrainCircuit} />}>
        <SettingsSwitch
          value={current?.enabled ?? false}
          disabled={!current || setting.saving}
          label={t("mobile.server.settings.brainContextEnable")}
          dark={theme === "dark"}
          onValueChange={(enabled) => {
            if (current && enabled !== current.enabled) setting.save(() => setBrainContext(enabled, serverId));
          }}
        />
      </SettingsRow>
    </SettingsSection>
  );
}

/**
 * Rooms listening of each agent of the host (`rooms-listening-v1`): with it on, the host waits for
 * new messages in the Rooms of the host's Rooms sign-in and starts a turn in that agent's chat. The
 * switch of an agent without the Rooms app stays off until the host connects it. An owner or admin
 * changes one agent at a time; the host checks the role again.
 */
export function ServerRoomsListeningRows({ serverId }: { serverId: string }) {
  const { t } = useText();
  const { theme } = useUniwind();
  const { loadRoomsListening, setRoomsListening } = useMobileWorkspaceActions();
  const setting = useHostSetting(
    queryKeys.roomsListening(useQueryScope(), serverId),
    () => loadRoomsListening(serverId),
    t("mobile.server.settings.roomsListeningLoadFailed"),
    t("mobile.server.settings.learningSaveFailed"),
  );
  const current = setting.value;
  return (
    <SettingsSection
      title={t("mobile.server.settings.roomsListening")}
      footer={setting.error ?? t("mobile.server.settings.roomsListeningDescription")}
    >
      {current
        ? current.agents.map((agent) => (
            <SettingsRow
              key={agent.id}
              description={agent.roomsConnected ? undefined : t("mobile.server.settings.roomsListeningNotConnected")}
            >
              <SettingsSwitch
                value={agent.listening}
                disabled={setting.saving || (!agent.roomsConnected && !agent.listening)}
                label={t("mobile.server.settings.roomsListeningAgent", { name: agent.name })}
                dark={theme === "dark"}
                onValueChange={(listening) => {
                  if (listening !== agent.listening)
                    setting.save(() => setRoomsListening({ agentId: agent.id, listening }, serverId));
                }}
              />
            </SettingsRow>
          ))
        : null}
    </SettingsSection>
  );
}
