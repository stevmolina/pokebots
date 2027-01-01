import type {
  AccountSession,
  AppInfo,
  AvatarColor,
  AvatarImageInput,
  BillingDesktopApi,
  CentralAuthUser,
  DynamicIslandGeometry,
  HostedServersDesktopApi,
  LicenseDesktopApi,
  MobileConnectedDevice,
  MobileConnectLink,
  MobileConnectTicket,
  RemoteNetworkRoute,
  RemoteNetworkRouteState,
  ServerNotificationLevel,
  ServerSummary,
  UpdateStatus,
} from "@pokebots/contracts/ipc";
import {
  Alert,
  AlertActions,
  AlertContent,
  AlertDescription,
  AlertIcon,
  Button,
  Tabs,
  TriangleAlert,
} from "@pokebots/ui";
import { BillingPanel } from "@pokebots/ui/features/billing/BillingPanel";
import { createBillingStore } from "@pokebots/ui/features/billing/billing-store";
import { LicenseSection } from "@pokebots/ui/features/billing/LicenseSection";
import { createLicenseStore } from "@pokebots/ui/features/billing/license-store";
import type { GeneralSettingsValue } from "@pokebots/ui/features/settings/app-settings";
import { SettingsDialogShell, type SettingsPagePlacement } from "@pokebots/ui/features/settings/SettingsDialogShell";
import { SettingsMachinesTab, type SettingsMachinesTabProps } from "@pokebots/ui/features/settings/SettingsMachinesTab";
import { SettingsMobileConnectTab } from "@pokebots/ui/features/settings/SettingsMobileConnectTab";
import type { SettingsProfileSharedRooms } from "@pokebots/ui/features/settings/SettingsProfileTab";
import { SettingsProfileTab } from "@pokebots/ui/features/settings/SettingsProfileTab";
import { SettingsUpdatesTab } from "@pokebots/ui/features/settings/SettingsUpdatesTab";
import { createSettingsHostedServersStore } from "@pokebots/ui/features/settings/stores/hosted-servers-store";
import { createSettingsMobileConnectStore } from "@pokebots/ui/features/settings/stores/mobile-connect-store";
import { createSettingsProfileStore } from "@pokebots/ui/features/settings/stores/profile-store";
import { createSettingsUpdatesStore } from "@pokebots/ui/features/settings/stores/updates-store";
import { cx } from "@pokebots/ui/utils";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, For, Loading, lazy, Show, untrack } from "solid-js";
import { useI18n } from "../../i18n-context";
import { ComputerUseSetup } from "../computer-use/ComputerUseSetup";
import { RemoteComputerSettings } from "../computer-use/RemoteComputerSettings";
import { SessionRunnerSettings } from "../computer-use/SessionRunnerSettings";
import { createMachineSetupStore, type MachineSetupCalls } from "../servers/machine-setup-store";
import { createShiplyTarget } from "../shiply/shiply-target";
import type { CodexLiveAccess } from "../speech/codex-live-access";
import { licenseContactUs, trackLicenseEvent } from "./license-analytics";
import { createNotificationLevelsStore } from "./notification-levels-store";
import { createProfileActivityStore } from "./profile-activity-store";
import { renderProfileShareImage } from "./profile-share-image";
import { type AgentDockSettingsModel, SettingsAgentDockTab } from "./SettingsAgentDockTab";
import { SettingsDynamicIslandTab } from "./SettingsDynamicIslandTab";
import { SettingsGeneralTab } from "./SettingsGeneralTab";
import { SettingsNotificationsTab } from "./SettingsNotificationsTab";
import { SettingsQuickChatTab } from "./SettingsQuickChatTab";
import { SettingsVoiceTab } from "./SettingsVoiceTab";
import {
  dynamicIslandSettingsShown,
  navItem,
  type SettingsSection,
  type SettingsTab,
  sectionOfTab,
  settingsSections,
  settingsTabShown,
} from "./settings-tabs";
import { createSettingsVoiceStore } from "./settings-voice-store";

const ShiplySettings = lazy(() => import("../shiply/ShiplySettings"));

export interface SettingsModalProps {
  open: boolean;
  value: GeneralSettingsValue;
  onValueChange: (value: GeneralSettingsValue) => void;
  /** True when the saved preferences could not be read, so the rows show default values. */
  preferencesLoadFailed?: boolean;
  /** Reads the saved preferences again. */
  onRetryPreferencesLoad?: () => void;
  appInfo: AppInfo | null;
  /** True in a window that shows one chat (#2964). It has no Dynamic Island tab: the main window owns the island. */
  chatWindow?: boolean;
  /** The built-in display's notch, null when it has none, or undefined before main answers. */
  builtInDisplayGeometry?: DynamicIslandGeometry | undefined;
  /** The agents of the active server for the Agent dock tab. Without it, the tab does not show. */
  agentDock?: AgentDockSettingsModel | undefined;
  /** The servers that the Notifications and Dynamic Island tabs and the Machines section list. */
  servers?: readonly ServerSummary[];
  /** Opens the settings of one machine in this modal. Without it, the Machines section does not show. */
  onOpenMachine?: ((serverId: string) => void) | undefined;
  /** Reads the accounts and tools of each machine for the Machines section. Without it, rows show the state only. */
  machineSetupCalls?: MachineSetupCalls | undefined;
  /** Opens where the user fixes a problem of a machine. Undefined for one that this account cannot fix. */
  fixMachine?: SettingsMachinesTabProps["fix"];
  /** Writes the notification level of a server. Resolves after `servers` shows it. */
  onSetServerNotificationLevel?: ((serverId: string, level: ServerNotificationLevel) => Promise<void>) | undefined;
  /** Mutes a server on this computer. No duration mutes until the user unmutes. */
  onSetServerMuted?: ((serverId: string, muted: boolean, durationMs?: number) => Promise<void>) | undefined;
  /** The server that the Notifications tab moves to. Each nonce moves once. */
  notificationFocusRequest?: { serverId: string; nonce: number } | null | undefined;
  updateStatus: UpdateStatus;
  onUpdateAction: () => Promise<void>;
  onOpenWhatsNew?: (() => void) | undefined;
  onCancelScheduledRestart?: () => Promise<void>;
  onRestartWhenIdle?: () => Promise<void>;
  onCancelIdleRestart?: () => Promise<void>;
  account: CentralAuthUser;
  onUpdateAccountName: (name: string) => Promise<void>;
  onUpdateAccountAvatar: (image: AvatarImageInput | null) => Promise<void>;
  /** Saves the chat color of the account. Members of each server of the user see it. */
  onSetChatColor: (color: AvatarColor | null) => Promise<void>;
  onCreateMobileConnect?: () => Promise<MobileConnectTicket>;
  onCancelMobileConnect?: () => Promise<void>;
  onGetMobileConnectLink?: () => Promise<MobileConnectLink | null>;
  onCreateMobileConnectLink?: () => Promise<MobileConnectLink>;
  onRevokeMobileConnectLink?: () => Promise<void>;
  onListMobileConnectedDevices?: () => Promise<MobileConnectedDevice[]>;
  onRevokeMobileConnectedDevice?: (sessionId: string) => Promise<void>;
  onGetRemoteNetworkRoute?: () => Promise<RemoteNetworkRouteState>;
  onSetRemoteNetworkRoute?: (route: RemoteNetworkRoute) => Promise<RemoteNetworkRouteState>;
  onListAccountSessions?: () => Promise<AccountSession[]>;
  onRevokeAccountSession?: (sessionId: string) => Promise<void>;
  onSignOut?: (() => Promise<void>) | undefined;
  /** My alias and ID for shared rooms. Without it, Account shows no row for them. */
  sharedRooms?: SettingsProfileSharedRooms | undefined;
  processAvatarFile?: (file: File) => Promise<AvatarImageInput>;
  billingApi?: BillingDesktopApi;
  /** The commercial license of the account. It shows only when the account server sells licenses. */
  licenseApi?: LicenseDesktopApi | undefined;
  /** Opens the sales contact, for a license with more users than the app sells. */
  onContactUs?: (() => void) | undefined;
  /** The account's hosted servers. The tab is shown only when the account server offers them. */
  hostedServersApi?: HostedServersDesktopApi | undefined;
  /** Opens the add server dialog from the Hosted servers tab. */
  onAddHostedServer?: (() => void) | undefined;
  /** Whether Codex on this computer can open live voice. Undefined while it is not known. */
  codexLiveAccess?: CodexLiveAccess | undefined;
  /** Opens the Providers section of this computer, where Codex signs in for live voice. */
  onConnectCodex?: (() => void) | undefined;
  /** A hosted server that the server menu asked to delete. Each nonce opens its confirmation once. */
  hostedServerDeleteRequest?: { serverId: string; nonce: number } | null;
  onTestNotification?: () => void | Promise<void>;
  /** Opens the operating system notification settings. Shown only on macOS and Windows. */
  onOpenNotificationSettings?: () => void | Promise<void>;
  restoreFocusTarget?: HTMLElement | null;
  /** The tab shown when the modal is created. Read once; the user moves between tabs after that. */
  initialTab?: SettingsTab | undefined;
  /** The tab shown each time the modal opens. Without it, the modal shows the tab that was open last. */
  openTab?: SettingsTab | undefined;
  mobileSignInRequest?: number | undefined;
  onMobileSignInRequestHandled?: (() => void) | undefined;
  /** Where the settings page shows, or nothing while the page is not on screen. */
  page: SettingsPagePlacement | undefined;
}

/**
 * The dialog shell: the tab list, the header, and one delegation per panel.
 *
 * Every panel's state is a store created here rather than inside its tab, because Kobalte unmounts
 * an unselected `Tabs.Content` when the dialog closes. A list owned by the tab would lose the rows
 * it is showing while it refetches on reopen.
 */
export function SettingsModal(props: SettingsModalProps) {
  const i18n = useI18n();
  const [activeTab, setActiveTab] = createSignal<SettingsTab>(
    untrack(() => (props.initialTab === "hosted-servers" ? "billing" : props.initialTab)) ?? "general",
  );
  /** The tab that each section opened on last, so a section reopens where the user left it. */
  const lastTabs: Partial<Record<SettingsSection, SettingsTab>> = {};
  function selectTab(tab: SettingsTab): void {
    lastTabs[sectionOfTab(tab).value] = tab;
    setActiveTab(tab);
  }
  let modalElement: HTMLElement | undefined;
  const profile = createSettingsProfileStore(props, () => activeTab() === "profile");
  const profileActivity = createProfileActivityStore(
    () => props.open && activeTab() === "profile",
    (stats) => renderProfileShareImage(props.account, stats),
  );
  const mobileConnect = createSettingsMobileConnectStore(props, () => activeTab() === "mobile-connect");
  const updates = createSettingsUpdatesStore(props);
  const billing = createBillingStore(
    () => props.billingApi,
    () => props.open && activeTab() === "billing",
  );
  const license = createLicenseStore(
    () => props.licenseApi,
    () => props.open && activeTab() === "billing",
    trackLicenseEvent,
  );
  const hostedServers = createSettingsHostedServersStore(props, () => activeTab() === "billing");
  /** The Shiply link belongs to the member on the server that the app shows. */
  const shiply = createShiplyTarget({
    server: () => props.servers?.find((server) => server.active),
    web: () => undefined,
  });
  const voice = createSettingsVoiceStore(() => props.open && activeTab() === "voice");
  const notificationLevels = createNotificationLevelsStore({
    visible: () => props.open && activeTab() === "notifications",
    servers: () => props.servers ?? [],
  });
  const machineSetup = createMachineSetupStore(
    () => props.machineSetupCalls,
    () => props.servers ?? [],
    () => props.open && activeTab() === "machines",
  );
  let handledHostedServerDeleteNonce = 0;
  createEffect(
    () => (props.open ? props.hostedServerDeleteRequest : null),
    (request) => {
      if (!request || request.nonce === handledHostedServerDeleteNonce) return;
      handledHostedServerDeleteNonce = request.nonce;
      hostedServers.requestDeleteById(request.serverId);
    },
  );

  const joinedServer = () => props.servers?.find((server) => server.active)?.kind === "remote";
  const dynamicIslandShown = () => dynamicIslandSettingsShown(props.appInfo?.platform, props.chatWindow === true);
  createEffect(
    () => {
      const tab = props.open ? props.openTab : undefined;
      return tab === "hosted-servers" ? "billing" : tab;
    },
    (tab) => {
      if (!tab) return;
      selectTab(tab);
    },
  );
  const agentDockShown = () =>
    settingsTabShown("agent-dock", { platform: props.appInfo?.platform, chatWindow: props.chatWindow === true }) &&
    props.agentDock !== undefined;
  const tabVisible = (tab: SettingsTab) =>
    settingsTabShown(tab, { platform: props.appInfo?.platform, chatWindow: props.chatWindow === true }) &&
    (tab !== "agent-dock" || props.agentDock !== undefined) &&
    (tab !== "machines" || props.onOpenMachine !== undefined);
  /** The sections of the list, each with the tabs that this computer shows. */
  const visibleSections = () =>
    settingsSections
      .map((section) => ({ section, tabs: section.tabs.filter(tabVisible) }))
      .filter((entry) => entry.tabs.length > 0);
  const activeSection = () => sectionOfTab(activeTab());
  const activeSectionTabs = () => activeSection().tabs.filter(tabVisible);
  /** A section with several tabs names itself in the heading, and its tabs are chips below it. */
  const title = () =>
    activeSectionTabs().length > 1 ? i18n.t(activeSection().titleKey) : i18n.t(navItem(activeTab()).titleKey);
  const description = () => i18n.t(navItem(activeTab()).descriptionKey);

  /**
   * The tab list holds one trigger for each section, with a value that never changes. Kobalte reads the
   * value of a trigger once, so a trigger that followed the open tab would send the list back to the
   * first one. The tabs inside a section are chips, and the panels are drawn below by `TabPanel`.
   */
  const tabsProps = {
    get value() {
      return activeSection().value;
    },
    onChange(value: string) {
      const entry = visibleSections().find((candidate) => candidate.section.value === value);
      if (!entry) return;
      const last = lastTabs[entry.section.value];
      selectTab(last && entry.tabs.includes(last) ? last : (entry.tabs[0] ?? "general"));
    },
    orientation: "vertical" as const,
    activationMode: "automatic" as const,
  };

  /** The panel of one tab. It exists only while its tab is open, as an unselected Kobalte panel did. */
  function TabPanel(panel: { tab: SettingsTab; class?: string; children: JSX.Element }) {
    return (
      <Show when={activeTab() === panel.tab}>
        <div class={cx("settings-modal-tab-panel", panel.class)} data-tab={panel.tab} data-selected="">
          {panel.children}
        </div>
      </Show>
    );
  }

  /** Shown above the rows that the preference read fills, while those rows show default values. */
  const preferencesLoadError = () => (
    <Show when={props.preferencesLoadFailed}>
      <Alert tone="danger" role="alert" report={{ operation: "settings", source: "system", cause_code: "unknown" }}>
        <AlertIcon>
          <TriangleAlert aria-hidden="true" />
        </AlertIcon>
        <AlertContent>
          <AlertDescription>{i18n.t("settings.preferences.loadFailed")}</AlertDescription>
        </AlertContent>
        <Show when={props.onRetryPreferencesLoad}>
          {(retry) => (
            <AlertActions>
              <Button type="button" variant="outline" size="sm" onClick={() => retry()()}>
                {i18n.t("common.retry")}
              </Button>
            </AlertActions>
          )}
        </Show>
      </Alert>
    </Show>
  );

  function updateSetting<Key extends keyof GeneralSettingsValue>(key: Key, value: GeneralSettingsValue[Key]): void {
    props.onValueChange({ ...props.value, [key]: value });
  }

  function updateSettings(patch: Partial<GeneralSettingsValue>): void {
    props.onValueChange({ ...props.value, ...patch });
  }

  return (
    <Tabs.Root {...tabsProps} class="settings-modal-tabs-root">
      <SettingsDialogShell
        class="app-settings-modal-shell"
        page={props.page}
        open={props.open}
        title={title()}
        description={description()}
        contentKey={activeTab()}
        restoreFocusTarget={props.restoreFocusTarget}
        onContentElement={(element) => (modalElement = element)}
        sidebar={
          <Tabs.List class="settings-modal-nav" aria-label={i18n.t("settings.sections.label")}>
            <For each={visibleSections()} keyed={(entry) => entry.section.value}>
              {(entry) => (
                <Tabs.Trigger
                  class="settings-modal-nav-item"
                  value={entry().section.value}
                  aria-current={activeSection().value === entry().section.value ? "page" : undefined}
                >
                  <span>{i18n.t(entry().section.titleKey)}</span>
                </Tabs.Trigger>
              )}
            </For>
          </Tabs.List>
        }
        subnav={
          <Show when={activeSectionTabs().length > 1}>
            <nav class="ui-pill-tabs settings-modal-chips" aria-label={i18n.t(activeSection().titleKey)}>
              <For each={activeSectionTabs()} keyed={(tab) => tab}>
                {(tab) => (
                  <Button
                    variant="ghost"
                    type="button"
                    class="ui-pill-tab"
                    aria-pressed={activeTab() === tab() ? "true" : "false"}
                    onClick={() => selectTab(tab())}
                  >
                    {i18n.t(navItem(tab()).titleKey)}
                  </Button>
                )}
              </For>
            </nav>
          </Show>
        }
      >
        <TabPanel tab="general">
          {preferencesLoadError()}
          <SettingsGeneralTab
            part="general"
            value={props.value}
            variant={props.appInfo?.variant ?? "production"}
            platform={props.appInfo?.platform}
            onUpdateSetting={updateSetting}
            onUpdateSettings={updateSettings}
            selectMount={modalElement}
            chatColor={props.account.chatColor ?? null}
            joinedServer={joinedServer()}
            onSetChatColor={props.onSetChatColor}
          />
        </TabPanel>

        <TabPanel tab="appearance">
          {preferencesLoadError()}
          <SettingsGeneralTab
            part="appearance"
            value={props.value}
            variant={props.appInfo?.variant ?? "production"}
            platform={props.appInfo?.platform}
            onUpdateSetting={updateSetting}
            onUpdateSettings={updateSettings}
            selectMount={modalElement}
            chatColor={props.account.chatColor ?? null}
            joinedServer={joinedServer()}
            onSetChatColor={props.onSetChatColor}
          />
        </TabPanel>

        <TabPanel tab="app-behavior">
          {preferencesLoadError()}
          <SettingsGeneralTab
            part="app-behavior"
            value={props.value}
            variant={props.appInfo?.variant ?? "production"}
            platform={props.appInfo?.platform}
            onUpdateSetting={updateSetting}
            onUpdateSettings={updateSettings}
            selectMount={modalElement}
            chatColor={props.account.chatColor ?? null}
            joinedServer={joinedServer()}
            onSetChatColor={props.onSetChatColor}
          />
        </TabPanel>

        <TabPanel tab="notifications">
          {preferencesLoadError()}
          <SettingsNotificationsTab
            value={props.value}
            onUpdateSetting={updateSetting}
            onUpdateSettings={updateSettings}
            onTestNotification={props.onTestNotification}
            onOpenNotificationSettings={
              props.appInfo?.platform === "darwin" || props.appInfo?.platform === "win32"
                ? props.onOpenNotificationSettings
                : undefined
            }
            levels={notificationLevels}
            onSetServerLevel={(serverId, level) =>
              props.onSetServerNotificationLevel?.(serverId, level) ?? Promise.resolve()
            }
            onSetServerMuted={(serverId, muted, durationMs) =>
              props.onSetServerMuted?.(serverId, muted, durationMs) ?? Promise.resolve()
            }
            focusRequest={props.notificationFocusRequest}
            menuMount={modalElement}
          />
        </TabPanel>

        <TabPanel tab="voice">
          <SettingsVoiceTab
            store={voice}
            selectMount={modalElement}
            codexLiveAccess={props.codexLiveAccess}
            onConnectCodex={props.onConnectCodex}
          />
        </TabPanel>

        <Show when={dynamicIslandShown()}>
          <TabPanel tab="dynamic-island">
            {preferencesLoadError()}
            <SettingsDynamicIslandTab
              value={props.value}
              variant={props.appInfo?.variant ?? "production"}
              platform={props.appInfo?.platform}
              builtInDisplayGeometry={props.builtInDisplayGeometry}
              servers={props.servers ?? []}
              onUpdateSetting={updateSetting}
              onUpdateSettings={updateSettings}
            />
          </TabPanel>
        </Show>

        <Show when={agentDockShown() && props.agentDock}>
          {(model) => (
            <TabPanel tab="agent-dock">
              <SettingsAgentDockTab model={model()} selectMount={modalElement} />
            </TabPanel>
          )}
        </Show>

        <Show when={tabVisible("quick-chat")}>
          <TabPanel tab="quick-chat">
            <SettingsQuickChatTab platform={props.appInfo?.platform} />
          </TabPanel>
        </Show>

        <TabPanel tab="computer-use">
          <ComputerUseSetup variant="settings" />
          <RemoteComputerSettings />
          <SessionRunnerSettings />
        </TabPanel>

        <TabPanel tab="profile" class="profile-panel">
          <SettingsProfileTab
            store={profile}
            account={props.account}
            activity={profileActivity}
            canListSessions={Boolean(props.onListAccountSessions)}
            canRevokeSession={Boolean(props.onRevokeAccountSession)}
            onSignOut={props.onSignOut}
            sharedRooms={props.sharedRooms}
          />
          <Show when={shiply()} keyed>
            {(target) => (
              <Loading>
                <ShiplySettings calls={target.calls} openUrl={(url) => void window.pokebots.openUrl(url)} />
              </Loading>
            )}
          </Show>
        </TabPanel>

        <TabPanel tab="billing">
          <BillingPanel
            store={billing}
            available={Boolean(props.billingApi)}
            hostedServers={hostedServers}
            onAddServer={hostedServers.state.available ? props.onAddHostedServer : undefined}
            license={
              <LicenseSection
                store={license}
                onManagePayment={() => void billing.openPortal({ flow: "manage" })}
                onContactUs={licenseContactUs(props.onContactUs)}
                billingDetails={props.billingApi}
              />
            }
          />
        </TabPanel>

        <TabPanel tab="mobile-connect">
          <SettingsMobileConnectTab
            store={mobileConnect}
            signInRequest={props.open ? props.mobileSignInRequest : undefined}
            onSignInRequestHandled={props.onMobileSignInRequestHandled}
            canCreateTicket={Boolean(props.onCreateMobileConnect)}
            canCancelTicket={Boolean(props.onCancelMobileConnect)}
            canManageLink={Boolean(props.onCreateMobileConnectLink && props.onRevokeMobileConnectLink)}
            canRevokeDevice={Boolean(props.onRevokeMobileConnectedDevice)}
            canSetRoute={Boolean(props.onSetRemoteNetworkRoute)}
          />
        </TabPanel>

        <TabPanel tab="updates">
          {preferencesLoadError()}
          <SettingsUpdatesTab
            store={updates}
            onOpenWhatsNew={props.onOpenWhatsNew}
            value={props.value}
            onUpdateSetting={updateSetting}
            selectMount={modalElement}
          />
        </TabPanel>

        <Show when={props.onOpenMachine}>
          {(openMachine) => (
            <TabPanel tab="machines">
              <SettingsMachinesTab
                machines={props.servers ?? []}
                onOpenMachine={openMachine()}
                setup={props.machineSetupCalls ? machineSetup : undefined}
                fix={props.fixMachine}
              />
            </TabPanel>
          )}
        </Show>
      </SettingsDialogShell>
    </Tabs.Root>
  );
}
