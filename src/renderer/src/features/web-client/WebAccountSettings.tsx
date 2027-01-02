import { type AppAppearance, isAppAppearance } from "@pokebots/contracts/app-appearance";
import type { AppLanguage } from "@pokebots/contracts/app-language";
import type { AvatarColor, CentralAuthUser, ServerSummary } from "@pokebots/contracts/ipc";
import type { AppTextKey } from "@pokebots/i18n";
import {
  Button,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  SettingsSection,
  SwitchField,
  Tabs,
  Textarea,
  toast,
} from "@pokebots/ui";
import { documentColorScheme } from "@pokebots/ui/document-color-scheme";
import { AppearanceSelect } from "@pokebots/ui/features/settings/AppearanceSelect";
import { ACTION_SOUND_CHOICES, TASK_SOUND_CHOICES } from "@pokebots/ui/features/settings/app-settings";
import { ChatBackgroundSetting } from "@pokebots/ui/features/settings/ChatBackgroundSetting";
import { OwnChatColorTrigger } from "@pokebots/ui/features/settings/ChatColorSetting";
import { LanguageSelect } from "@pokebots/ui/features/settings/LanguageSelect";
import { NotificationMatrix, NotificationScopeTitle } from "@pokebots/ui/features/settings/NotificationMatrix";
import { SendShortcutSelect } from "@pokebots/ui/features/settings/SendShortcutSelect";
import { SettingsDialogShell, type SettingsPagePlacement } from "@pokebots/ui/features/settings/SettingsDialogShell";
import { SettingsMachinesTab, type SettingsMachinesTabProps } from "@pokebots/ui/features/settings/SettingsMachinesTab";
import type { SettingsProfileSharedRooms } from "@pokebots/ui/features/settings/SettingsProfileTab";
import { SettingsProfileTab } from "@pokebots/ui/features/settings/SettingsProfileTab";
import { SidebarChatOrderSelect } from "@pokebots/ui/features/settings/SidebarChatOrderSelect";
import { SoundChoiceSelect } from "@pokebots/ui/features/settings/SoundChoiceSelect";
import { createSettingsProfileStore } from "@pokebots/ui/features/settings/stores/profile-store";
import { useText } from "@pokebots/ui/text";
import { createEffect, createSignal, Loading, lazy, onCleanup, Show } from "solid-js";
import { readActionSoundChoice, setActionSoundChoice } from "../../action-sounds";
import { setShowAgentSteps, useShowAgentSteps } from "../../agent-steps-preference";
import { setCompactMessageActions, useCompactMessageActions } from "../../compact-message-actions-preference";
import { playSoundChoice, readTaskSound, setTaskSound } from "../../completion-sound";
import { webReportsEnabled } from "../../error-reports";
import { useLayout } from "../../layout";
import { currentDevicePlatform, setSendShortcutMode, useSendShortcutMode } from "../../send-shortcut-preference";
import { managedVoiceChoice, saveManagedVoiceChoice } from "../conversation/managed-voice-notice";
import {
  setGeminiLive,
  setGeminiLiveTimings,
  useGeminiLive,
  useGeminiLiveTimings,
} from "../conversation/stores/gemini-live-preference";
import { createMachineSetupStore, type MachineSetupCalls } from "../servers/machine-setup-store";
import { ChatBackdropSetting } from "../settings/ChatBackdropSetting";
import { MotionSwitches } from "../settings/MotionSwitches";
import type { ShiplyCalls } from "../shiply/shiply-port";
import { connectionLogText } from "./connection-log";
import type { WebAccountCalls } from "./web-account";
import { sendWebAnalyticsChoice, setWebAnalyticsEnabled } from "./web-analytics";
import { setWebChatBackground, useWebChatBackground } from "./web-chat-background";
import { setWebLiveVoice, useWebLiveVoice } from "./web-live-voice";
import type { WebNotificationSettings } from "./web-notification-settings";
import type { WebPush } from "./web-push";

const ShiplySettings = lazy(() => import("../shiply/ShiplySettings"));

const TABS = ["preferences", "profile", "machines"] as const;
type WebAccountSettingsTab = (typeof TABS)[number];

const TAB_ITEMS = {
  profile: {
    titleKey: "webClient.settings.account.title",
    descriptionKey: "settings.tab.profile.description",
  },
  preferences: {
    titleKey: "webClient.settings.general.title",
    descriptionKey: "webClient.settings.preferences.description",
  },
  machines: {
    titleKey: "app.settingsPage.machines",
    descriptionKey: "settings.tab.machines.description",
  },
} as const satisfies Record<WebAccountSettingsTab, { titleKey: AppTextKey; descriptionKey: AppTextKey }>;

export interface WebAccountSettingsProps {
  open: boolean;
  geminiLiveAvailable?: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where the settings page shows, or nothing while the page is not on screen. */
  page: SettingsPagePlacement | undefined;
  account: CentralAuthUser;
  calls: WebAccountCalls;
  language: AppLanguage;
  onChangeLanguage: (language: AppLanguage) => void;
  appearance: AppAppearance;
  onChangeAppearance: (appearance: AppAppearance) => void;
  /** Closes these settings and opens the plans and servers of the account. */
  onOpenBilling: () => void;
  /** The machines of the account, for the Machines section. */
  machines: readonly ServerSummary[];
  /** Opens the settings of one machine in this modal. */
  onOpenMachine: (serverId: string) => void;
  /** The reads for the accounts and tools of each machine. */
  machineSetupCalls?: MachineSetupCalls | undefined;
  fixMachine?: SettingsMachinesTabProps["fix"];
  onSignOut: () => Promise<void>;
  sharedRooms?: SettingsProfileSharedRooms | undefined;
  /** The levels of each host and its agents, which apply on all devices of the user. */
  notifications: WebNotificationSettings;
  /** Web Push of this browser: notifications while no window of the app shows. */
  /** The Shiply link of this member on the connected host. Absent, the host does not serve `shiply-v1`. */
  shiply?: ShiplyCalls | undefined;
  openUrl: (url: string) => void;
  webPush?: WebPush | undefined;
  /** Opens Preferences at the notification row of one host. Each nonce opens once. */
  notificationFocusRequest?: { serverId: string; nonce: number } | null | undefined;
  /** Opens the Machines section, as the Back row of a machine's settings does. Each nonce opens once. */
  machinesRequest?: number | null | undefined;
}

/**
 * The account's own settings in the web client, where Settings opens the settings of a host. Profile
 * is the desktop tab and store; Preferences holds what this browser keeps. Sites are in the settings
 * of their server.
 */
export default function WebAccountSettings(props: WebAccountSettingsProps) {
  const [reportsEnabled, setReportsEnabled] = createSignal(webReportsEnabled());
  const { t, errorMessage } = useText();
  const saveChatColor = (color: AvatarColor | null) =>
    void props.calls
      .setChatColor(color)
      .catch((error: unknown) => toast.error(errorMessage(error, t("settings.preferences.saveFailed")), { error }));
  const [activeTab, setActiveTab] = createSignal<WebAccountSettingsTab>("profile");
  const [copiedLog, setCopiedLog] = createSignal(false);
  // Shown when the browser refuses the copy, so the user can still select the text by hand.
  const [logFallback, setLogFallback] = createSignal<string | null>(null);
  const copyConnectionLog = async () => {
    const text = connectionLogText();
    try {
      await navigator.clipboard.writeText(text);
      setLogFallback(null);
      setCopiedLog(true);
      setTimeout(() => setCopiedLog(false), 2_000);
    } catch {
      setLogFallback(text);
    }
  };
  const [taskSound, setTaskSoundChoice] = createSignal(readTaskSound());
  const sendShortcutMode = useSendShortcutMode();
  const layout = useLayout();
  const showAgentSteps = useShowAgentSteps();
  const compactMessageActions = useCompactMessageActions();
  const chatBackground = useWebChatBackground();
  const webLiveVoice = useWebLiveVoice();
  // Playback reads the stored value on each event, so the menus follow a change from another tab.
  const [soundChoice, setSoundChoice] = createSignal(readActionSoundChoice());
  const readSoundSettings = () => {
    setTaskSoundChoice(readTaskSound());
    setSoundChoice(readActionSoundChoice());
  };
  window.addEventListener("storage", readSoundSettings);
  onCleanup(() => window.removeEventListener("storage", readSoundSettings));
  let modalElement: HTMLElement | undefined;

  const profile = createSettingsProfileStore(
    {
      get open() {
        return props.open;
      },
      get account() {
        return props.account;
      },
      onUpdateAccountName: (name) => props.calls.updateName(name),
      onUpdateAccountAvatar: (image) => props.calls.updateAvatar(image),
      onListAccountSessions: () => props.calls.listSessions(),
      onRevokeAccountSession: (sessionId) => props.calls.revokeSession(sessionId),
    },
    () => activeTab() === "profile",
  );
  const navItem = () => TAB_ITEMS[activeTab()];
  // A server menu or a settings link opens the notification levels, which are in Preferences.
  createEffect(
    () => (props.open ? props.notificationFocusRequest : null),
    (request) => {
      if (request) setActiveTab("preferences");
    },
  );

  // The request counter never resets, so the effect runs again on each later opening with the same
  // value. Act only on a value that this component has not handled yet. It starts at 0, so a first
  // mount that comes with a request (Back from a machine before settings ever opened) still acts on it.
  let handledMachinesRequest = 0;
  createEffect(
    () => (props.open ? props.machinesRequest : null),
    (request) => {
      if (!request || request === handledMachinesRequest) return;
      handledMachinesRequest = request;
      setActiveTab("machines");
    },
  );

  const machineSetup = createMachineSetupStore(
    () => props.machineSetupCalls,
    () => props.machines,
    () => props.open && activeTab() === "machines",
  );

  return (
    <Tabs.Root
      value={activeTab()}
      onChange={(value: string) => {
        const tab = TABS.find((candidate) => candidate === value);
        if (tab) setActiveTab(tab);
      }}
      orientation="vertical"
      activationMode="automatic"
      class="settings-modal-tabs-root"
    >
      <SettingsDialogShell
        class="app-settings-modal-shell"
        open={props.open}
        page={props.page}
        title={t(navItem().titleKey)}
        description={t(navItem().descriptionKey)}
        contentKey={activeTab()}
        onContentElement={(element) => (modalElement = element)}
        sidebar={
          <>
            <Tabs.List class="settings-modal-nav" aria-label={t("settings.sections.label")}>
              {TABS.map((tab) => {
                const item = TAB_ITEMS[tab];
                return (
                  <Tabs.Trigger
                    class="settings-modal-nav-item"
                    value={tab}
                    aria-current={activeTab() === tab ? "page" : undefined}
                  >
                    <span>{t(item.titleKey)}</span>
                  </Tabs.Trigger>
                );
              })}
            </Tabs.List>
            <div class="settings-modal-nav">
              <Button
                variant="ghost"
                type="button"
                class="settings-modal-nav-item"
                onClick={() => {
                  props.onOpenChange(false);
                  props.onOpenBilling();
                }}
              >
                <span>{t("account.menu.billing")}</span>
              </Button>
            </div>
          </>
        }
      >
        <Tabs.Content value="profile" class="settings-modal-tab-panel profile-panel" data-tab="profile">
          <SettingsProfileTab
            store={profile}
            account={props.account}
            canListSessions
            canRevokeSession
            onSignOut={props.onSignOut}
            sharedRooms={props.sharedRooms}
          />
          <Show when={props.shiply} keyed>
            {(calls) => (
              <Loading>
                <ShiplySettings calls={calls} openUrl={props.openUrl} />
              </Loading>
            )}
          </Show>
        </Tabs.Content>

        <Tabs.Content value="machines" class="settings-modal-tab-panel" data-tab="machines">
          <SettingsMachinesTab
            machines={props.machines}
            onOpenMachine={props.onOpenMachine}
            setup={machineSetup}
            fix={props.fixMachine}
          />
        </Tabs.Content>

        <Tabs.Content value="preferences" class="settings-modal-tab-panel" data-tab="preferences">
          <SettingsSection title={t("settings.appBehavior.title")}>
            <ItemGroup class="settings-modal-card">
              <Item class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{t("settings.sendShortcut.title")}</ItemTitle>
                  <ItemDescription>{t("settings.sendShortcut.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <SendShortcutSelect
                    value={sendShortcutMode()}
                    onChange={(mode) => setSendShortcutMode(mode)}
                    devicePlatform={currentDevicePlatform()}
                    {...(modalElement ? { mount: modalElement } : {})}
                  />
                </ItemActions>
              </Item>
              <Item class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{t("sidebar.order.title")}</ItemTitle>
                  <ItemDescription>{t("settings.chatOrder.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <SidebarChatOrderSelect
                    value={layout.sidebarChatOrder()}
                    onChange={layout.setSidebarChatOrder}
                    {...(modalElement ? { mount: modalElement } : {})}
                  />
                </ItemActions>
              </Item>
              <SwitchField
                checked={showAgentSteps()}
                onChange={(checked) => setShowAgentSteps(checked)}
                label={t("settings.showAgentSteps.title")}
                description={t("settings.showAgentSteps.description")}
              />
              <SwitchField
                checked={compactMessageActions()}
                onChange={(checked) => setCompactMessageActions(checked)}
                label={t("settings.compactMessageActions.title")}
                description={t("settings.compactMessageActions.description")}
              />
              <Item class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{t("settings.language.title")}</ItemTitle>
                  <ItemDescription>{t("settings.language.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <LanguageSelect
                    value={props.language}
                    onChange={props.onChangeLanguage}
                    {...(modalElement ? { mount: modalElement } : {})}
                  />
                </ItemActions>
              </Item>
              <Item class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{t("settings.appearance.theme.title")}</ItemTitle>
                  <ItemDescription>{t("settings.appearance.theme.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <AppearanceSelect
                    value={props.appearance}
                    onChange={(value) => {
                      // The web client lists no palettes, so each value is an appearance.
                      if (isAppAppearance(value)) props.onChangeAppearance(value);
                    }}
                    {...(modalElement ? { mount: modalElement } : {})}
                  />
                </ItemActions>
              </Item>
              <Item class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{t("settings.chatColor.title")}</ItemTitle>
                  <ItemDescription>{t("settings.chatColor.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <OwnChatColorTrigger value={props.account.chatColor ?? null} onChange={saveChatColor} />
                </ItemActions>
              </Item>
              <Item class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{t("settings.chatBackground.title")}</ItemTitle>
                  <ItemDescription>{t("settings.chatBackground.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <ChatBackgroundSetting
                    scheme={documentColorScheme()}
                    light={chatBackground().chatBackgroundLight}
                    dark={chatBackground().chatBackgroundDark}
                    onChange={setWebChatBackground}
                  />
                </ItemActions>
              </Item>
              <Item class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{t("settings.chatBackdrop.title")}</ItemTitle>
                  <ItemDescription>{t("settings.chatBackdrop.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <ChatBackdropSetting {...(modalElement ? { mount: modalElement } : {})} />
                </ItemActions>
              </Item>
              <MotionSwitches />
            </ItemGroup>
          </SettingsSection>
          {/* The choice is kept in this browser and holds for each server that serves live voice. */}
          <SettingsSection title={t("settings.voice.live.section")}>
            <ItemGroup class="settings-modal-card">
              <SwitchField
                checked={managedVoiceChoice(props.account.id) === "local"}
                onChange={(local) => saveManagedVoiceChoice(props.account.id, local ? "local" : null)}
                label={t("error.voice.managedLocal")}
              />
              {/* Gemini 4 Live is the main live voice: it comes first, and it wins over Codex when both are on. */}
              <Show when={props.geminiLiveAvailable}>
                <SwitchField
                  checked={useGeminiLive()}
                  onChange={setGeminiLive}
                  label={t("settings.voice.geminiLive.title")}
                  description={t("settings.voice.geminiLive.description")}
                />
                <SwitchField
                  checked={useGeminiLiveTimings()}
                  onChange={setGeminiLiveTimings}
                  label={t("settings.voice.timings.title")}
                  description={t("settings.voice.timings.description")}
                />
              </Show>
              <SwitchField
                checked={webLiveVoice()}
                onChange={(checked) => setWebLiveVoice(checked)}
                label={t("settings.voice.speech.codexLive.title")}
                description={t("settings.voice.speech.codexLive.serverDescription")}
              />
            </ItemGroup>
          </SettingsSection>
          <SettingsSection title={t("settings.analytics.title")}>
            <ItemGroup class="settings-modal-card">
              <SwitchField
                checked={reportsEnabled()}
                onChange={(value) => {
                  setReportsEnabled(setWebAnalyticsEnabled(value));
                  sendWebAnalyticsChoice(props.calls)
                    .then(() => setReportsEnabled(webReportsEnabled()))
                    .catch(() => undefined);
                }}
                label={t("settings.analytics.title")}
                description={t("settings.analytics.webDescription")}
              />
            </ItemGroup>
          </SettingsSection>
          <SettingsSection
            title={
              <NotificationScopeTitle
                title={t("settings.notifications.whatYouHear")}
                scope="settings.notifications.allDevices"
              />
            }
          >
            <NotificationMatrix
              servers={props.notifications.matrixServers()}
              device="browser"
              onSetServerLevel={props.notifications.setServerLevel}
              onSetAgentLevel={props.notifications.setAgentLevel}
              onMute={props.notifications.mute}
              onUnmute={props.notifications.unmute}
              onRetry={props.notifications.retry}
              focusRequest={props.open ? props.notificationFocusRequest : null}
              menuMount={modalElement}
            />
          </SettingsSection>
          <SettingsSection title={t("settings.notifications.thisBrowser")}>
            <ItemGroup class="settings-modal-card">
              <Show when={props.webPush?.support() === "ready" ? props.webPush : undefined}>
                {(webPush) => (
                  <SwitchField
                    checked={webPush().enabled()}
                    disabled={webPush().busy()}
                    onChange={(checked) => void webPush().setEnabled(checked)}
                    label={t("settings.webPush.title")}
                    description={
                      webPush().failed()
                        ? t("settings.webPush.failed")
                        : webPush().permission() === "denied"
                          ? t("settings.webPush.blocked")
                          : t("settings.webPush.description")
                    }
                  />
                )}
              </Show>
              <Show when={props.webPush?.support() === "install"}>
                <Item class="settings-modal-row">
                  <ItemContent>
                    <ItemTitle>{t("settings.webPush.title")}</ItemTitle>
                    <ItemDescription>{t("settings.webPush.installHint")}</ItemDescription>
                  </ItemContent>
                </Item>
              </Show>
              <Item class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{t("settings.taskSound.title")}</ItemTitle>
                  <ItemDescription>{t("settings.taskSound.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <SoundChoiceSelect
                    label={t("settings.taskSound.title")}
                    choices={TASK_SOUND_CHOICES}
                    value={taskSound()}
                    onChange={(value) => {
                      setTaskSoundChoice(value);
                      setTaskSound(value);
                      playSoundChoice(value);
                    }}
                    onPreview={playSoundChoice}
                    mount={modalElement}
                  />
                </ItemActions>
              </Item>
              <Item class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{t("settings.soundFeedback.title")}</ItemTitle>
                  <ItemDescription>{t("settings.soundFeedback.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <SoundChoiceSelect
                    label={t("settings.soundFeedback.title")}
                    choices={ACTION_SOUND_CHOICES}
                    value={soundChoice()}
                    onChange={(value) => {
                      setSoundChoice(value);
                      setActionSoundChoice(value);
                    }}
                    onPreview={playSoundChoice}
                    mount={modalElement}
                  />
                </ItemActions>
              </Item>
            </ItemGroup>
          </SettingsSection>
          <SettingsSection title={t("webClient.settings.connectionLog.title")}>
            <ItemGroup class="settings-modal-card">
              <Item class="settings-modal-row">
                <ItemContent>
                  <ItemTitle>{t("webClient.settings.connectionLog.title")}</ItemTitle>
                  <ItemDescription>{t("webClient.settings.connectionLog.description")}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Button variant="outline" type="button" onClick={() => void copyConnectionLog()}>
                    {copiedLog() ? t("common.copied") : t("common.copy")}
                  </Button>
                </ItemActions>
              </Item>
              <Show when={logFallback()}>
                {(text) => (
                  <Item class="settings-modal-row">
                    <ItemContent>
                      <ItemDescription>{t("webClient.settings.connectionLog.copyFailed")}</ItemDescription>
                      <Textarea
                        readonly
                        rows={8}
                        value={text()}
                        aria-label={t("webClient.settings.connectionLog.title")}
                        onFocus={(event) => event.currentTarget.select()}
                      />
                    </ItemContent>
                  </Item>
                )}
              </Show>
            </ItemGroup>
          </SettingsSection>
        </Tabs.Content>
      </SettingsDialogShell>
    </Tabs.Root>
  );
}
