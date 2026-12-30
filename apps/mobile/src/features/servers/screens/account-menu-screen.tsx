import { type Href, router, Stack } from "expo-router";
import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import type { LucideIcon } from "lucide-react-native";
import Brain from "lucide-react-native/icons/brain";
import CalendarClock from "lucide-react-native/icons/calendar-clock";
import ChartArea from "lucide-react-native/icons/chart-area";
import Check from "lucide-react-native/icons/check";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import GalleryVerticalEnd from "lucide-react-native/icons/gallery-vertical-end";
import ListChecks from "lucide-react-native/icons/list-checks";
import Monitor from "lucide-react-native/icons/monitor";
import Pin from "lucide-react-native/icons/pin";
import PinOff from "lucide-react-native/icons/pin-off";
import Plus from "lucide-react-native/icons/plus";
import Settings2 from "lucide-react-native/icons/settings-2";
import SlidersHorizontal from "lucide-react-native/icons/sliders-horizontal";
import Sparkles from "lucide-react-native/icons/sparkles";
import Store from "lucide-react-native/icons/store";
import UsersRound from "lucide-react-native/icons/users-round";
import Waypoints from "lucide-react-native/icons/waypoints";
import X from "lucide-react-native/icons/x";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useCSSVariable } from "uniwind";
import { mobileUserName } from "@/features/auth/api/mobile-user-name";
import { useMobileSession } from "@/features/auth/context/mobile-session-context";
import { AccountRoomCode } from "@/features/rooms-shared/components/account-room-identity";
import { hostedServerCalls } from "@/features/servers/api/hosted-servers";
import { DrawerMachineList, useMachineChoices } from "@/features/servers/components/drawer-machines";
import { useDrawerServerValues } from "@/features/servers/components/use-drawer-server-values";
import {
  type DrawerToolId,
  reorderDrawerTools,
  setDrawerToolPinned,
  useDrawerToolLayout,
} from "@/features/servers/model/drawer-tools";
import {
  refreshHostedServerAvailability,
  useHostedServerAvailability,
} from "@/features/servers/model/hosted-server-availability";
import { type MenuSection, menuSectionOrder, moveMenuTool } from "@/features/servers/model/menu-sections";
import { SettingsContent, SettingsRow, SettingsSection } from "@/features/settings/components/settings-content";
import { RowIcon } from "@/features/settings/components/settings-row-icon";
import { DrawerPinnedWorkflows, useDrawerWorkflows } from "@/features/workflows/components/drawer-workflows";
import { type MobileServer, useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { serverRowState } from "@/features/workspace/model/server-row-state";
import { AndroidHeaderButton } from "@/shared/components/android-header-button";
import { ProfileAvatar } from "@/shared/components/profile-avatar";
import { devFeatureOverride } from "@/shared/lib/dev-feature-overrides";
import { haptics } from "@/shared/lib/haptics";
import { refreshMobileFeatures, useMobileFeature } from "@/shared/lib/mobile-features";
import { isAndroid } from "@/shared/lib/platform";
import { useText } from "@/shared/lib/text";

/** The same dimming as a disabled settings row. */
const UNPINNED_OPACITY = 0.45;

interface MenuTool {
  icon: LucideIcon;
  label: string;
  value?: string | null;
  /** A value that asks for the person, such as threads with unread messages. */
  accentValue?: boolean;
  /** The server is not connected, and only its last connection had this tool. */
  disabled?: boolean;
}

/**
 * The menu that the avatar of the home screen opens, as the account sheet of the reference: a close
 * button at the top left, then cards of one to four rows under small gray labels. Machine (the open
 * machine, which opens the machine list in place), Work, Tools, Machine settings, and the account,
 * which opens Settings. Edit at the top right pins, unpins and moves the tools in their cards; plus
 * adds a machine. Every tool of the old drawer is here, with the same rules for when it shows.
 */
export function AccountMenuScreen() {
  const { t } = useText();
  const { session } = useMobileSession();
  const servers = useMobileWorkspaceSelector((current) => current.servers);
  const activeServerId = useMobileWorkspaceSelector((current) => current.activeServer.id);
  const activeServer = servers.find((server) => server.id === activeServerId);
  const [editing, setEditing] = useState(false);
  const [machinesOpen, setMachinesOpen] = useState(false);
  const { current: machine } = useMachineChoices();
  // The first tap that leaves the sheet wins: a fast second tap must not open a second screen.
  const leaving = useRef(false);

  // The plus button opens the plans and the account's hosted servers when the account can have
  // hosted servers and the feature flag of this build is on, as the drawer's plus did.
  const userId = session?.user.id ?? "";
  const apiUrl = session?.apiUrl ?? "";
  const accountHasPlans = useHostedServerAvailability((state) => state.userId === userId && state.available);
  const ownsHostedServers = useHostedServerAvailability((state) => state.userId === userId && state.ownsServers);
  const cloudServersOn = useMobileFeature(apiUrl, "cloudServers");
  const showsPlans = devFeatureOverride("cloudServers") ?? ((accountHasPlans && cloudServersOn) || ownsHostedServers);
  useEffect(() => {
    if (!session) return;
    void refreshHostedServerAvailability(session.user.id, hostedServerCalls(session));
    void refreshMobileFeatures(session.apiUrl);
  }, [session]);

  /** Closes the sheet and opens `href` on the stack under it. */
  function go(href: Href) {
    if (leaving.current) return;
    leaving.current = true;
    void haptics.impact("soft");
    router.back();
    router.push(href);
  }
  function close() {
    if (leaving.current) return;
    leaving.current = true;
    void haptics.impact("soft");
    router.back();
  }
  function toggleEditing() {
    void haptics.selection();
    setMachinesOpen(false);
    setEditing((current) => !current);
  }
  const addMachine = () =>
    go(showsPlans ? { pathname: "/hosted-server", params: { entryPoint: "drawer" } } : "/add-server");

  const displayName = session ? mobileUserName(session.user) : "";
  const avatarUrl = session?.user.avatarUrl ? new URL(session.user.avatarUrl, session.apiUrl).toString() : null;
  const editLabel = editing ? t("mobile.server.menu.doneEditing") : t("mobile.server.menu.edit");
  const addLabel = showsPlans ? t("mobile.server.drawer.add") : t("mobile.server.drawer.join");
  const foreground = String(useThemeColor("foreground"));
  const androidActions = useRef({ toggleEditing, addMachine });
  useLayoutEffect(() => {
    androidActions.current = { toggleEditing, addMachine };
  });
  const androidRightOptions = useMemo(
    () => ({
      headerRight: () => (
        <View className="flex-row items-center">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={editLabel}
            android_ripple={{ borderless: true, radius: 20 }}
            className="size-12 items-center justify-center rounded-full"
            onPress={() => androidActions.current.toggleEditing()}
          >
            {editing ? (
              <Check color={foreground} size={22} strokeWidth={2} />
            ) : (
              <SlidersHorizontal color={foreground} size={20} strokeWidth={2} />
            )}
          </Pressable>
          {!editing ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={addLabel}
              android_ripple={{ borderless: true, radius: 20 }}
              className="size-12 items-center justify-center rounded-full"
              onPress={() => androidActions.current.addMachine()}
            >
              <Plus color={foreground} size={22} strokeWidth={2} />
            </Pressable>
          ) : null}
        </View>
      ),
    }),
    [addLabel, editLabel, editing, foreground],
  );

  return (
    <>
      {isAndroid ? (
        <>
          <AndroidHeaderButton placement="left" icon={X} accessibilityLabel={t("common.close")} onPress={close} />
          <Stack.Screen options={androidRightOptions} />
        </>
      ) : (
        <>
          <Stack.Toolbar placement="left">
            <Stack.Toolbar.Button icon="xmark" accessibilityLabel={t("common.close")} onPress={close}>
              {t("common.close")}
            </Stack.Toolbar.Button>
          </Stack.Toolbar>
          <Stack.Toolbar placement="right">
            <Stack.Toolbar.Button
              icon={editing ? "checkmark" : "slider.horizontal.3"}
              accessibilityLabel={editLabel}
              onPress={toggleEditing}
            />
            <Stack.Toolbar.Button icon="plus" accessibilityLabel={addLabel} hidden={editing} onPress={addMachine} />
          </Stack.Toolbar>
        </>
      )}
      <SettingsContent>
        {session && !editing ? (
          <SettingsSection title={t("mobile.server.menu.account")}>
            <View>
              <SettingsRow
                leading={<ProfileAvatar neutral name={displayName} imageUrl={avatarUrl} size={40} />}
                accessibilityLabel={`${displayName}, ${t("mobile.server.drawer.settings")}`}
                onPress={() => go("/settings")}
              >
                <Typography.Paragraph numberOfLines={1}>{displayName}</Typography.Paragraph>
              </SettingsRow>
              <View className="pb-3 pe-4 ps-16">
                <AccountRoomCode />
                <Typography.Paragraph type="body-xs" className="text-grouped-secondary">
                  {session.user.email}
                </Typography.Paragraph>
              </View>
            </View>
          </SettingsSection>
        ) : null}
        {machine && !editing ? (
          <SettingsSection title={t("mobile.server.menu.machine")}>
            <SettingsRow
              leading={machine.mark(32)}
              supportingText={machine.detail}
              expanded={machinesOpen}
              disclosure={false}
              trailing={<Chevron open={machinesOpen} />}
              accessibilityLabel={`${machine.label}, ${machine.detail}`}
              onPress={() => {
                void haptics.selection();
                setMachinesOpen((open) => !open);
              }}
            >
              <Typography.Paragraph numberOfLines={1}>{machine.label}</Typography.Paragraph>
            </SettingsRow>
            {machinesOpen ? (
              <View className="px-1.5 pt-1">
                <DrawerMachineList onChosen={() => setMachinesOpen(false)} />
              </View>
            ) : null}
          </SettingsSection>
        ) : null}
        {activeServer ? <ServerToolSections server={activeServer} editing={editing} onNavigate={go} /> : null}
        {editing ? (
          <Typography.Paragraph type="body-xs" className="px-4 text-grouped-secondary">
            {t("mobile.server.menu.toolsHint")}
          </Typography.Paragraph>
        ) : null}
      </SettingsContent>
    </>
  );
}

function Chevron({ open }: { open: boolean }) {
  const muted = String(useCSSVariable("--pokebots-text-grouped-secondary"));
  return (
    <View style={{ transform: [{ rotate: open ? "180deg" : "0deg" }] }}>
      <ChevronDown size={18} color={muted} strokeWidth={1.75} />
    </View>
  );
}

/**
 * The tools of the open server in their cards, each with its current value. In edit mode every tool
 * of the server shows, dimmed when unpinned, with a pin button and buttons that move it in its card.
 */
function ServerToolSections({
  server,
  editing,
  onNavigate,
}: {
  server: MobileServer;
  editing: boolean;
  onNavigate: (href: Href) => void;
}) {
  const { t } = useText();
  const tools = useServerTools(server);
  const layout = useDrawerToolLayout();
  const serverId = server.id;
  const routes: Record<DrawerToolId | "settings", Href> = {
    rooms: { pathname: "/server-rooms", params: { serverId } },
    tasks: { pathname: "/server-tasks" },
    routines: { pathname: "/server-routines", params: { serverId } },
    workflows: { pathname: "/server-workflows", params: { serverId } },
    marketplace: { pathname: "/server-marketplace", params: { serverId } },
    usage: { pathname: "/server-usage", params: { serverId } },
    brain: { pathname: "/brain", params: { serverId } },
    library: { pathname: "/server-library", params: { serverId } },
    providers: { pathname: "/server-settings/providers", params: { serverId } },
    remoteDesktop: { pathname: "/remote-desktop/[serverId]", params: { serverId } },
    members: { pathname: "/server-settings/members", params: { serverId } },
    settings: { pathname: "/server-settings", params: { serverId } },
  };
  const available = layout.order.filter((id) => tools.byId[id] !== null);
  const sections = menuSectionOrder(available, editing ? [] : layout.hidden);
  const titles: Record<MenuSection, string> = {
    work: t("mobile.server.menu.work"),
    tools: t("mobile.server.menu.tools"),
    machineSettings: t("mobile.server.menu.machineSettings"),
  };

  /** Moves a tool one place up or down in its card. The other cards keep their order. */
  function move(id: DrawerToolId, ids: readonly DrawerToolId[], step: -1 | 1) {
    void haptics.selection();
    reorderDrawerTools(moveMenuTool(available, ids, id, step));
  }

  return (
    <>
      {sections.map(({ section, ids }) => {
        // Server settings always shows at the end of its card, also when every other tool is unpinned.
        const settingsRow = section === "machineSettings";
        if (ids.length === 0 && !settingsRow) return null;
        return (
          <SettingsSection key={section} title={titles[section]}>
            {ids.flatMap((id) => {
              const tool = tools.byId[id];
              if (!tool) return [];
              const pinned = !layout.hidden.includes(id);
              const index = ids.indexOf(id);
              const row = editing ? (
                <EditToolRow
                  key={id}
                  tool={tool}
                  pinned={pinned}
                  canMoveUp={index > 0}
                  canMoveDown={index < ids.length - 1}
                  onMove={(step) => move(id, ids, step)}
                  onPinnedChange={(next) => {
                    void haptics.selection();
                    setDrawerToolPinned(id, next);
                  }}
                />
              ) : (
                <SettingsRow
                  key={id}
                  leading={<RowIcon icon={tool.icon} />}
                  value={tool.value && !tool.accentValue ? tool.value : undefined}
                  trailing={tool.value && tool.accentValue ? <AccentValue value={tool.value} /> : undefined}
                  disabled={tool.disabled}
                  accessibilityLabel={tool.value ? `${tool.label}, ${tool.value}` : tool.label}
                  onPress={() => onNavigate(routes[id])}
                >
                  <Typography.Paragraph numberOfLines={1}>{tool.label}</Typography.Paragraph>
                </SettingsRow>
              );
              return id === "workflows" && !editing && tools.pinnedWorkflows.length > 0
                ? [
                    row,
                    <View key="pinned-workflows" className="py-1 pr-2">
                      <DrawerPinnedWorkflows
                        serverId={serverId}
                        pinned={tools.pinnedWorkflows}
                        onNavigate={onNavigate}
                      />
                    </View>,
                  ]
                : [row];
            })}
            {settingsRow && !editing ? (
              <SettingsRow leading={<RowIcon icon={Settings2} />} onPress={() => onNavigate(routes.settings)}>
                <Typography.Paragraph>{t("mobile.server.drawer.serverSettings")}</Typography.Paragraph>
              </SettingsRow>
            ) : null}
          </SettingsSection>
        );
      })}
    </>
  );
}

/** A value that asks for the person, in the accent color, before the chevron. */
function AccentValue({ value }: { value: string }) {
  const muted = String(useCSSVariable("--pokebots-text-grouped-secondary"));
  return (
    <View className="flex-row items-center gap-2">
      <Typography.Paragraph className="font-medium text-accent-text">{value}</Typography.Paragraph>
      <ChevronDown size={18} color={muted} strokeWidth={1.5} style={{ transform: [{ rotate: "-90deg" }] }} />
    </View>
  );
}

/** A tool in edit mode: dimmed when unpinned, a pin button, and buttons that move it in its card. */
function EditToolRow({
  tool,
  pinned,
  canMoveUp,
  canMoveDown,
  onMove,
  onPinnedChange,
}: {
  tool: MenuTool;
  pinned: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (step: -1 | 1) => void;
  onPinnedChange: (pinned: boolean) => void;
}) {
  const { t } = useText();
  const foreground = String(useCSSVariable("--pokebots-text-primary"));
  const muted = String(useCSSVariable("--pokebots-text-grouped-secondary"));
  const control = (label: string, enabled: boolean, onPress: () => void, children: React.ReactNode) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !enabled }}
      disabled={!enabled}
      hitSlop={4}
      onPress={onPress}
      className="h-10 w-9 items-center justify-center"
      style={({ pressed }) => ({ opacity: !enabled ? 0.25 : pressed ? 0.6 : 1 })}
    >
      {children}
    </Pressable>
  );
  return (
    <SettingsRow
      leading={
        <View style={{ opacity: pinned ? 1 : UNPINNED_OPACITY }}>
          <RowIcon icon={tool.icon} />
        </View>
      }
      trailing={
        <View className="flex-row items-center">
          {control(t("mobile.server.drawer.moveUp"), canMoveUp, () => onMove(-1), <Chevron open />)}
          {control(t("mobile.server.drawer.moveDown"), canMoveDown, () => onMove(1), <Chevron open={false} />)}
          {control(
            pinned
              ? t("mobile.server.drawer.unpinToolNamed", { name: tool.label })
              : t("mobile.server.drawer.pinToolNamed", { name: tool.label }),
            true,
            () => onPinnedChange(!pinned),
            pinned ? (
              <Pin color={foreground} fill={foreground} size={17} strokeWidth={1.8} />
            ) : (
              <PinOff color={muted} size={17} strokeWidth={1.8} />
            ),
          )}
        </View>
      }
    >
      <Typography.Paragraph numberOfLines={1} style={{ opacity: pinned ? 1 : UNPINNED_OPACITY }}>
        {tool.label}
      </Typography.Paragraph>
    </SettingsRow>
  );
}

/**
 * The tools of a server with their values, as the drawer had them. A tool that the server does not
 * have is null; a tool that only its last connection had is disabled.
 */
function useServerTools(server: MobileServer): {
  byId: Record<DrawerToolId, MenuTool | null>;
  pinnedWorkflows: ReturnType<typeof useDrawerWorkflows>["pinned"];
} {
  const { t } = useText();
  const serverId = server.id;
  const values = useDrawerServerValues(server, true);
  const workflows = useDrawerWorkflows(serverId, true);
  // A connected host that shares its screen. The host decides which members it lets in.
  const remoteDesktop = useMobileWorkspaceSelector((current) =>
    serverRowState(current, serverId, (checks) => checks.canControlComputer(serverId)),
  );
  // An older host has no storage routes, so it has no Library, as on desktop.
  const brain = useMobileWorkspaceSelector((current) => current.canUseBrain(serverId));
  const library = useMobileWorkspaceSelector((current) =>
    serverRowState(current, serverId, (checks) => checks.canReadServerStorage(serverId)),
  );
  // Only an owner or admin of a host with `providers-v1` manages its providers, as on the desktop rail.
  const providers = useMobileWorkspaceSelector((current) =>
    serverRowState(current, serverId, (checks) => checks.canManageProviders(serverId)),
  );
  const roomsAvailable = useMobileWorkspaceSelector(
    (current) =>
      current.canUseRooms(serverId) &&
      (current.canUseDirectRooms ||
        current.canUsePokebotsIntegrations(serverId) ||
        server.role === "owner" ||
        server.role === "admin"),
  );
  const tasksRow = useMobileWorkspaceSelector((current) =>
    serverRowState(current, serverId, (checks) => checks.canUseTasks(serverId)),
  );
  const workflowsRow = useMobileWorkspaceSelector((current) =>
    serverRowState(current, serverId, (checks) => checks.canUseWorkflows(serverId)),
  );
  return {
    byId: {
      rooms: roomsAvailable ? { icon: UsersRound, label: t("rooms.title") } : null,
      tasks: values.tasks
        ? {
            icon: ListChecks,
            label: t("mobile.app.route.threads"),
            value: values.tasks.value,
            accentValue: values.tasks.needsYou,
          }
        : tasksRow === "disabled"
          ? { icon: ListChecks, label: t("mobile.app.route.threads"), disabled: true }
          : null,
      routines: { icon: CalendarClock, label: t("mobile.app.route.schedule"), value: values.nextRoutine },
      workflows: workflows.supported
        ? {
            icon: Waypoints,
            label: t("mobile.app.route.workflows"),
            value: workflows.value,
            accentValue: workflows.needsYou,
          }
        : workflowsRow === "disabled"
          ? { icon: Waypoints, label: t("mobile.app.route.workflows"), disabled: true }
          : null,
      brain: brain ? { icon: Brain, label: t("mobile.brain.title") } : null,
      marketplace: { icon: Store, label: t("mobile.workspace.preview.apps") },
      usage: { icon: ChartArea, label: t("mobile.app.route.usage"), value: values.usage },
      library:
        library === "hidden"
          ? null
          : { icon: GalleryVerticalEnd, label: t("mobile.app.route.library"), disabled: library === "disabled" },
      providers:
        providers === "hidden"
          ? null
          : { icon: Sparkles, label: t("mobile.server.route.providers"), disabled: providers === "disabled" },
      remoteDesktop:
        remoteDesktop === "hidden"
          ? null
          : { icon: Monitor, label: t("mobile.app.route.remoteDesktop"), disabled: remoteDesktop === "disabled" },
      members: { icon: UsersRound, label: t("mobile.app.route.members"), value: values.members },
    },
    pinnedWorkflows: workflows.pinned,
  };
}
