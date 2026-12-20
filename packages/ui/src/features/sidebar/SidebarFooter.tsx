/**
 * The bottom of the open chat sidebar: two quiet buttons on one borderless row.
 *
 * 1. Profile: the account photo with the status dot of the active machine. Its menu stays short: the
 *    weekly usage, the plan, the machine switch, a "Go to" submenu with every page, a Help submenu
 *    with the mobile app and community links, Settings and the account actions.
 * 2. Connect apps: a grid button that opens the Marketplace modal.
 */

import {
  Brain,
  BriefcaseBusiness,
  Button,
  ChevronRight,
  CircleQuestionMark,
  Compass,
  Download,
  DropdownMenu,
  Gauge,
  LayoutGrid,
  LogOut,
  MessageCircle,
  MessageSquare,
  Monitor,
  MotionTooltip,
  RefreshCw,
  Settings,
  Smartphone,
  Sparkles,
  Spinner,
  Store,
  UserAvatar,
  UserPlus,
  Zap,
} from "@pokebots/ui";
import { Dynamic } from "@solidjs/web";
import { createMemo, For, Show } from "solid-js";
import { useText } from "../../text";
import { AllMachinesMark } from "../servers/MachineIcon";
import { ServerMark } from "../servers/ServerRail";
import { XMark } from "../settings/brand-marks";
import { shortcutText } from "../shortcuts/shortcut-registry";
import { HelpMenuItems } from "../updates/HelpMenu";
import { MachineDock } from "./MachineDock";
import { usePillPages } from "./SidebarPill";
import type { SidebarPages } from "./sidebar-pages";
import { useSidebarScope } from "./sidebar-scope";

/** The share of the busiest provider window, for the Weekly usage row. */
function usedPercent(pages: SidebarPages): number | null {
  let least: number | null = null;
  for (const row of pages.usageRows) {
    const values = [row.remainingPercent, ...row.windows.map((window) => window.remainingPercent)].filter(
      (value): value is number => value !== null,
    );
    for (const value of values) least = least === null ? value : Math.min(least, value);
  }
  return least === null ? null : Math.max(0, Math.min(100, Math.round(100 - least)));
}

/**
 * The profile button and its menu. `compact` shows the photo alone, as the top corner of a phone does.
 */
export function SidebarProfileMenu(props: {
  pages: SidebarPages;
  compact?: boolean;
  placement?: "top-start" | "bottom-start";
}) {
  const { props: sidebar } = useSidebarScope();
  const { t } = useText();
  const list = usePillPages(() => props.pages);
  let trigger: HTMLElement | undefined;
  const servers = () => sidebar.serverMenu?.servers ?? [];
  const active = createMemo(() => servers().find((server) => server.active));
  const allSelected = () => sidebar.serverMenu?.allMachines?.active === true || sidebar.machineChips?.chosen === null;
  const online = () => (active()?.state ?? "online") === "online";
  const account = () => props.pages.account;
  const name = () => account()?.name?.trim() || account()?.email || sidebar.serverName;
  const used = () => usedPercent(props.pages);
  const openFromTrigger = (open: (button: HTMLElement) => void) => () => {
    if (trigger) open(trigger);
  };
  return (
    <DropdownMenu.Root placement={props.placement ?? "top-start"} gutter={8}>
      <DropdownMenu.Trigger
        ref={(element: HTMLElement) => {
          trigger = element;
        }}
        class={["sidebar-footer-profile no-drag", { "sidebar-footer-profile-compact": props.compact }]}
        aria-label={t("sidebar.footer.profile", { name: name() })}
      >
        <span class="sidebar-footer-avatar" aria-hidden="true">
          <Show
            when={account()}
            fallback={
              <Show
                when={allSelected()}
                fallback={
                  <ServerMark
                    server={active() ?? { id: sidebar.serverName, name: sidebar.serverName, logoUrl: null }}
                  />
                }
              >
                <AllMachinesMark />
              </Show>
            }
          >
            {(user) => <UserAvatar user={user()} decorative />}
          </Show>
          <span class="sidebar-footer-status" data-online={online() ? "" : undefined} />
        </span>
        <Show when={!props.compact}>
          <span class="sidebar-footer-meta">
            <span class="sidebar-footer-name">{name()}</span>
            <span class="sidebar-footer-sub">
              {allSelected() ? t("server.allMachines.title") : (active()?.name ?? sidebar.serverName)}
            </span>
          </span>
        </Show>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          class="agent-context-menu sidebar-more-menu sidebar-footer-menu"
          aria-label={t("sidebar.footer.menu")}
        >
          <DropdownMenu.Item onSelectAfterClose={openFromTrigger(props.pages.onUsage)}>
            <Gauge class="agent-context-icon size-4" aria-hidden="true" />
            <span>{t("sidebar.footer.weeklyUsage")}</span>
            <Show when={used()}>
              {(value) => <span class="ui-menu-trailing">{t("sidebar.footer.used", { percent: value() })}</span>}
            </Show>
          </DropdownMenu.Item>
          <Show when={props.pages.onUpgrade}>
            {(upgrade) => (
              <DropdownMenu.Item onSelectAfterClose={() => upgrade()()}>
                <Zap class="agent-context-icon size-4" aria-hidden="true" />
                <span>{t("sidebar.footer.upgrade")}</span>
              </DropdownMenu.Item>
            )}
          </Show>
          <Show when={sidebar.serverMenu}>
            {(menu) => (
              <>
                <DropdownMenu.Separator />
                <MachineDock
                  menu={menu()}
                  allSelected={allSelected()}
                  chips={sidebar.machineChips}
                  icons={sidebar.machineIcons}
                />
              </>
            )}
          </Show>
          <DropdownMenu.Separator />
          {/* Every page lives here, so the menu keeps about eight rows. */}
          <DropdownMenu.Sub>
            <DropdownMenu.SubTrigger>
              <Compass class="agent-context-icon size-4" aria-hidden="true" />
              <span>{t("sidebar.footer.goTo")}</span>
              <ChevronRight class="agent-context-submenu-chevron size-4" aria-hidden="true" />
            </DropdownMenu.SubTrigger>
            <DropdownMenu.Portal>
              <DropdownMenu.SubContent
                class="ui-action-menu agent-context-menu agent-context-submenu"
                aria-label={t("sidebar.footer.goTo")}
              >
                <DropdownMenu.Item onSelectAfterClose={openFromTrigger(props.pages.onChats)}>
                  <MessageCircle class="agent-context-icon size-4" aria-hidden="true" />
                  <span>{t("sidebar.pill.chats")}</span>
                </DropdownMenu.Item>
                <For each={list()} keyed={(page) => page.id}>
                  {(page) => (
                    <DropdownMenu.Item onSelectAfterClose={openFromTrigger(page().open)}>
                      <Dynamic component={page().icon} class="agent-context-icon size-4" aria-hidden="true" />
                      <span>{page().label}</span>
                    </DropdownMenu.Item>
                  )}
                </For>
                <Show when={props.pages.onComputers}>
                  {(open) => (
                    <DropdownMenu.Item onSelectAfterClose={openFromTrigger(open())}>
                      <Monitor class="agent-context-icon size-4" aria-hidden="true" />
                      <span>{t("server.computers.title")}</span>
                    </DropdownMenu.Item>
                  )}
                </Show>
                <Show when={props.pages.onRooms}>
                  {(open) => (
                    <DropdownMenu.Item onSelectAfterClose={openFromTrigger(open())}>
                      <MessageSquare class="agent-context-icon size-4" aria-hidden="true" />
                      <span>{t("rooms.title")}</span>
                    </DropdownMenu.Item>
                  )}
                </Show>
                <Show when={props.pages.onBrain}>
                  {(open) => (
                    <DropdownMenu.Item onSelectAfterClose={openFromTrigger(open())}>
                      <Brain class="agent-context-icon size-4" aria-hidden="true" />
                      <span>{t("app.rail.brain")}</span>
                    </DropdownMenu.Item>
                  )}
                </Show>
                <Show when={props.pages.onProviders}>
                  {(open) => (
                    <DropdownMenu.Item onSelectAfterClose={openFromTrigger(open())}>
                      <Sparkles class="agent-context-icon size-4" aria-hidden="true" />
                      <span>{t("app.rail.providers")}</span>
                    </DropdownMenu.Item>
                  )}
                </Show>
                <Show when={props.pages.onCrm}>
                  {(open) => (
                    <DropdownMenu.Item onSelectAfterClose={openFromTrigger(open())}>
                      <BriefcaseBusiness class="agent-context-icon size-4" aria-hidden="true" />
                      <span>{t("app.rail.crm")}</span>
                    </DropdownMenu.Item>
                  )}
                </Show>
                <Show when={props.pages.onMarketplace}>
                  {(onMarketplace) => (
                    <DropdownMenu.Item onSelectAfterClose={() => onMarketplace()()}>
                      <Store class="agent-context-icon size-4" aria-hidden="true" />
                      <span>{t("app.rail.marketplace")}</span>
                    </DropdownMenu.Item>
                  )}
                </Show>
              </DropdownMenu.SubContent>
            </DropdownMenu.Portal>
          </DropdownMenu.Sub>
          {/* Help also holds the mobile app and community links. The Discord link is the Help one. */}
          <DropdownMenu.Sub
            onOpenChange={(next: boolean) => {
              if (next) props.pages.help.onOpen?.();
            }}
          >
            <DropdownMenu.SubTrigger>
              <CircleQuestionMark class="agent-context-icon size-4" aria-hidden="true" />
              <span>{t("app.help.label")}</span>
              <ChevronRight class="agent-context-submenu-chevron size-4" aria-hidden="true" />
            </DropdownMenu.SubTrigger>
            <DropdownMenu.Portal>
              <DropdownMenu.SubContent
                class="ui-action-menu agent-context-menu help-menu"
                aria-label={t("app.help.label")}
              >
                <HelpMenuItems {...props.pages.help} />
                <Show when={props.pages.onMobileApp || props.pages.onFollowX}>
                  <DropdownMenu.Separator />
                  <Show when={props.pages.onMobileApp}>
                    {(open) => (
                      <DropdownMenu.Item onSelectAfterClose={() => open()()}>
                        <Smartphone class="agent-context-icon size-4" aria-hidden="true" />
                        <span>{t("sidebar.mobileApp.title")}</span>
                      </DropdownMenu.Item>
                    )}
                  </Show>
                  <Show when={props.pages.onFollowX}>
                    {(open) => (
                      <DropdownMenu.Item onSelectAfterClose={() => open()()}>
                        <XMark class="agent-context-icon size-4" />
                        <span>{t("sidebar.community.followX")}</span>
                      </DropdownMenu.Item>
                    )}
                  </Show>
                </Show>
              </DropdownMenu.SubContent>
            </DropdownMenu.Portal>
          </DropdownMenu.Sub>
          <DropdownMenu.Item onSelectAfterClose={openFromTrigger(props.pages.onSettings)}>
            <Settings class="agent-context-icon size-4" aria-hidden="true" />
            <span>{t("app.rail.settings")}</span>
            <Show
              when={props.pages.settingsNotice}
              fallback={
                <Show when={props.pages.settingsShortcut ? props.pages.shortcutPlatform : undefined}>
                  {(platform) => <span class="ui-menu-trailing">{shortcutText("settings", platform())}</span>}
                </Show>
              }
            >
              {(notice) => <span class="ui-menu-trailing sidebar-more-notice">{notice()}</span>}
            </Show>
          </DropdownMenu.Item>
          <Show when={props.pages.onIndependent}>
            {(open) => (
              <DropdownMenu.Item onSelectAfterClose={() => open()()}>
                <span>{t("composer.runOn.independentTitle")}</span>
              </DropdownMenu.Item>
            )}
          </Show>
          <Show when={props.pages.onAddAccount || props.pages.onSignOut}>
            <DropdownMenu.Separator />
            <Show when={props.pages.onAddAccount}>
              {(add) => (
                <DropdownMenu.Item onSelectAfterClose={() => add()()}>
                  <UserPlus class="agent-context-icon size-4" aria-hidden="true" />
                  <span>{t("sidebar.footer.addAccount")}</span>
                </DropdownMenu.Item>
              )}
            </Show>
            <Show when={props.pages.onSignOut}>
              {(signOut) => (
                <DropdownMenu.Item onSelectAfterClose={() => signOut()()}>
                  <LogOut class="agent-context-icon size-4" aria-hidden="true" />
                  <span>{t("account.menu.signOut")}</span>
                </DropdownMenu.Item>
              )}
            </Show>
          </Show>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/**
 * The grid button of the footer. It opens the Marketplace at once, as a modal over the window. The custom MCP
 * servers that its menu had on the web client are part of the Marketplace now.
 */
function ConnectAppsButton(props: { pages: SidebarPages; class?: string }) {
  const { t } = useText();
  return (
    <Show when={props.pages.onMarketplace}>
      {(onMarketplace) => (
        <MotionTooltip content={t("sidebar.footer.connectApps")}>
          <Button
            variant="ghost"
            type="button"
            class={["sidebar-footer-round no-drag", props.class]}
            aria-label={t("sidebar.footer.connectApps")}
            onClick={() => onMarketplace()()}
          >
            <LayoutGrid aria-hidden="true" />
          </Button>
        </MotionTooltip>
      )}
    </Show>
  );
}

/**
 * Manual app update button in the sidebar footer. Lets the user check for, download, or restart to
 * install an update on demand instead of restarting automatically.
 */
function UpdateAppButton(props: { pages: SidebarPages; class?: string }) {
  return (
    <Show when={props.pages.update}>
      {(update) => (
        <MotionTooltip content={update().label}>
          <Button
            variant="ghost"
            type="button"
            class={["sidebar-footer-round sidebar-footer-update no-drag", props.class]}
            data-has-update={update().hasUpdate ? "true" : undefined}
            aria-label={update().label}
            aria-busy={update().busy ? "true" : undefined}
            disabled={update().disabled || update().busy}
            onClick={() => update().onAction()}
          >
            <Show when={!update().busy} fallback={<Spinner size="sm" aria-hidden="true" />}>
              <Show when={update().phase === "available"} fallback={<RefreshCw aria-hidden="true" />}>
                <Download aria-hidden="true" />
              </Show>
            </Show>
            <Show when={update().hasUpdate && !update().busy}>
              <span class="sidebar-footer-update-dot" aria-hidden="true" />
            </Show>
          </Button>
        </MotionTooltip>
      )}
    </Show>
  );
}

export function SidebarFooter(props: { pages: SidebarPages }) {
  const { t } = useText();
  return (
    <div class="sidebar-footer" role="toolbar" aria-label={t("sidebar.footer.label")}>
      <SidebarProfileMenu pages={props.pages} />
      <div class="sidebar-footer-actions">
        <UpdateAppButton pages={props.pages} />
        <ConnectAppsButton pages={props.pages} />
      </div>
    </div>
  );
}
