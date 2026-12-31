/** The profile and app controls at the bottom of the chat sidebar. */

import { planLimitWindowKind } from "@pokebots/team-client/plan-limits";
import {
  ArrowLeft,
  Button,
  Check,
  ChevronRight,
  DropdownMenu,
  LayoutGrid,
  MotionTooltip,
  Plus,
  UserAvatar,
} from "@pokebots/ui";
import { createMemo, createSignal, For, Show } from "solid-js";
import { useText } from "../../text";
import { AllMachinesMark } from "../servers/MachineIcon";
import { ServerMark } from "../servers/ServerRail";
import { XMark } from "../settings/brand-marks";
import { RoomsCodeMenuItem } from "../shared-rooms/RoomsIdentity";
import { shortcutText } from "../shortcuts/shortcut-registry";
import { HelpMenuItems } from "../updates/HelpMenu";
import { SidebarUpdates } from "../updates/SidebarUpdates";
import { MachineDock } from "./MachineDock";
import { accountMenuPages, type SidebarPages } from "./sidebar-pages";
import { useSidebarScope } from "./sidebar-scope";

function AccountMenu(props: {
  actions: SidebarPages["accountSwitcher"];
  onAddAccount: SidebarPages["onAddAccount"];
  onSignOut: SidebarPages["onSignOut"];
  current: SidebarPages["account"];
}) {
  const { t } = useText();
  const [rows, setRows] = createSignal<
    Awaited<ReturnType<NonNullable<SidebarPages["accountSwitcher"]>["listSavedAccounts"]>>
  >([]);
  const [loading, setLoading] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  let generation = 0;
  async function load() {
    const actions = props.actions;
    if (!actions) return;
    const request = ++generation;
    setLoading(true);
    setFailed(false);
    setRows([]);
    try {
      const accounts = await actions.listSavedAccounts();
      if (request === generation) setRows(accounts);
    } catch {
      if (request === generation) setFailed(true);
    } finally {
      if (request === generation) setLoading(false);
    }
  }
  async function select(id: string) {
    if (busy()) return;
    setBusy(true);
    setFailed(false);
    try {
      await props.actions?.switchAccount(id);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <DropdownMenu.Sub
      overlap
      onOpenChange={(open: boolean) => {
        if (open && !busy()) void load();
      }}
    >
      <DropdownMenu.SubTrigger>
        <span>{t("sidebar.footer.accounts")}</span>
        <ChevronRight class="agent-context-submenu-chevron size-4" aria-hidden="true" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent
          class="ui-action-menu agent-context-menu account-choices"
          aria-label={t("sidebar.footer.accounts")}
        >
          <For each={rows()} keyed={(row) => row.id}>
            {(row) => {
              const active = () => row().email === props.current?.email;
              return (
                <DropdownMenu.Item
                  class="account-choice"
                  closeOnSelect={false}
                  aria-current={active() ? "true" : undefined}
                  disabled={busy()}
                  onSelect={() => {
                    if (!active()) void select(row().id);
                  }}
                >
                  <span class="sidebar-footer-avatar">
                    <UserAvatar
                      decorative
                      user={{ ...row(), avatarUrl: active() ? (props.current?.avatarUrl ?? null) : null }}
                    />
                  </span>
                  <span class="sidebar-footer-meta">
                    <span class="sidebar-footer-name">{row().name || row().email}</span>
                    <Show when={row().name}>
                      <span class="sidebar-footer-sub">{row().email}</span>
                    </Show>
                  </span>
                  <Show when={active()}>
                    <Check class="ui-menu-trailing size-4" aria-hidden="true" />
                  </Show>
                </DropdownMenu.Item>
              );
            }}
          </For>
          <Show when={failed() || busy() || loading()}>
            <span class="account-choice-status" role="status">
              {failed() ? t("sidebar.footer.switchFailed") : t("common.loading")}
            </span>
          </Show>
          <Show when={props.actions?.addAccount ?? props.onAddAccount}>
            {(add) => (
              <>
                <Show when={rows().length > 0}>
                  <DropdownMenu.Separator />
                </Show>
                <DropdownMenu.Item disabled={busy()} onSelectAfterClose={() => add()()}>
                  <Plus class="size-4" aria-hidden="true" />
                  <span>{t("sidebar.footer.addAccount")}</span>
                </DropdownMenu.Item>
              </>
            )}
          </Show>
          <Show when={props.onSignOut}>
            {(signOut) => (
              <DropdownMenu.Item disabled={busy()} onSelectAfterClose={() => signOut()()}>
                <span>{t("account.menu.signOut")}</span>
              </DropdownMenu.Item>
            )}
          </Show>
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}

/** Weekly usage is the busiest reported weekly window across the connected accounts. */
function usedPercent(pages: SidebarPages): number | undefined {
  let least: number | undefined;
  for (const row of pages.usageRows) {
    for (const window of row.windows) {
      if (planLimitWindowKind(window.durationMins).kind !== "weekly") continue;
      const remaining = window.remainingPercent;
      if (Number.isFinite(remaining)) least = Math.min(least ?? remaining, remaining);
    }
  }
  return least === undefined ? undefined : Math.max(0, Math.min(100, Math.round(100 - least)));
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
  const pages = createMemo(() => accountMenuPages(props.pages, t));
  const mainPages = () => pages().filter((page) => page.place === "main");
  const morePages = () => pages().filter((page) => page.place === "more");
  const [more, setMore] = createSignal(false);
  let gotoMenu: HTMLElement | undefined;
  /** The list changes in place, so the keyboard focus moves to its first row. */
  function showMore(next: boolean) {
    setMore(next);
    requestAnimationFrame(() => gotoMenu?.querySelector<HTMLElement>('[role="menuitem"]')?.focus());
  }
  let trigger: HTMLElement | undefined;
  const servers = () => sidebar.serverMenu?.servers ?? [];
  const active = createMemo(() => servers().find((server) => server.active));
  const filter = () => sidebar.allMachines?.filter;
  const filtered = () => servers().find((server) => server.id === filter());
  const allSelected = () => sidebar.serverMenu?.allMachines?.active === true || sidebar.machineChips?.chosen === null;
  const online = () => (active()?.state ?? "online") === "online";
  const account = () => props.pages.account;
  const name = () => account()?.name?.trim() || account()?.email || sidebar.serverName;
  const used = () => usedPercent(props.pages);
  const openFromTrigger = (open: (button: HTMLElement) => void) => () => {
    if (trigger) open(trigger);
  };
  const settingsHint = () => (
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
  );
  return (
    <DropdownMenu.Root
      placement={props.placement ?? "top-start"}
      gutter={8}
      onOpenChange={(open: boolean) => {
        if (open) props.pages.onOpenAccountMenu?.();
      }}
    >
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
              {allSelected()
                ? t("server.allMachines.title")
                : (filtered()?.name ?? active()?.name ?? sidebar.serverName)}
            </span>
          </span>
        </Show>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          class="agent-context-menu sidebar-more-menu sidebar-footer-menu"
          aria-label={t("sidebar.footer.menu")}
        >
          <Show when={account()}>
            {(user) => (
              <div class="sidebar-footer-account">
                <span class="sidebar-footer-avatar">
                  <UserAvatar user={user()} decorative />
                </span>
                <div class="sidebar-footer-account-details">
                  <span class="sidebar-footer-account-name" dir="auto">
                    {name()}
                  </span>
                  <Show when={props.pages.accountRoomsCode} keyed>
                    {(code) => <RoomsCodeMenuItem code={code} />}
                  </Show>
                </div>
              </div>
            )}
          </Show>
          <DropdownMenu.Item class="sidebar-footer-usage" onSelectAfterClose={openFromTrigger(props.pages.onUsage)}>
            <span class="sidebar-footer-usage-text">
              <span>{t("sidebar.footer.weeklyUsage")}</span>
              <Show when={used() !== undefined}>
                <span>{t("sidebar.footer.used", { percent: used() ?? 0 })}</span>
              </Show>
            </span>
            <Show when={used() !== undefined}>
              <span class="sidebar-footer-usage-track" aria-hidden="true">
                <span style={{ "inline-size": `${used()}%` }} />
              </span>
            </Show>
          </DropdownMenu.Item>
          <Show when={props.pages.onUpgrade}>
            {(upgrade) => (
              <DropdownMenu.Item onSelectAfterClose={() => upgrade()()}>
                <span>{t("sidebar.footer.upgrade")}</span>
              </DropdownMenu.Item>
            )}
          </Show>
          <Show when={sidebar.serverMenu}>
            {(menu) => (
              <MachineDock menu={menu()} allSelected={allSelected()} chips={sidebar.machineChips} filter={filter()} />
            )}
          </Show>
          {/* Go to keeps the daily pages. More lists the other pages in the same submenu. */}
          <DropdownMenu.Sub
            overlap
            onOpenChange={(next: boolean) => {
              if (!next) setMore(false);
            }}
          >
            <DropdownMenu.SubTrigger>
              <span>{t("sidebar.footer.goTo")}</span>
              <ChevronRight class="agent-context-submenu-chevron size-4" aria-hidden="true" />
            </DropdownMenu.SubTrigger>
            <DropdownMenu.Portal>
              <DropdownMenu.SubContent
                ref={(element: HTMLElement) => {
                  gotoMenu = element;
                }}
                class="ui-action-menu agent-context-menu agent-context-submenu sidebar-goto-menu"
                aria-label={more() ? t("app.rail.more") : t("sidebar.footer.goTo")}
              >
                <Show
                  when={more()}
                  fallback={
                    <>
                      <For each={mainPages()} keyed={(page) => page.id}>
                        {(page) => (
                          <DropdownMenu.Item onSelectAfterClose={openFromTrigger(page().open)}>
                            <span>{page().label}</span>
                          </DropdownMenu.Item>
                        )}
                      </For>
                      <Show when={morePages().length > 0}>
                        <DropdownMenu.Item closeOnSelect={false} onSelect={() => showMore(true)}>
                          <span>{t("app.rail.more")}</span>
                          <ChevronRight class="agent-context-submenu-chevron size-4" aria-hidden="true" />
                        </DropdownMenu.Item>
                      </Show>
                    </>
                  }
                >
                  <DropdownMenu.Item
                    closeOnSelect={false}
                    onSelect={() => showMore(false)}
                    aria-label={t("common.back")}
                  >
                    <ArrowLeft class="size-4" aria-hidden="true" />
                    <span>{t("app.rail.more")}</span>
                  </DropdownMenu.Item>
                  <For each={morePages()} keyed={(page) => page.id}>
                    {(page) => (
                      <DropdownMenu.Item onSelectAfterClose={openFromTrigger(page().open)}>
                        <span>{page().label}</span>
                      </DropdownMenu.Item>
                    )}
                  </For>
                </Show>
              </DropdownMenu.SubContent>
            </DropdownMenu.Portal>
          </DropdownMenu.Sub>
          <Show
            when={props.pages.onMobileApp || props.pages.onIndependent}
            fallback={
              <DropdownMenu.Item onSelectAfterClose={openFromTrigger(props.pages.onSettings)}>
                <span>{t("app.rail.settings")}</span>
                {settingsHint()}
              </DropdownMenu.Item>
            }
          >
            <DropdownMenu.Sub overlap>
              <DropdownMenu.SubTrigger>
                <span>{t("app.rail.settings")}</span>
                {settingsHint()}
                <Show
                  when={!props.pages.settingsNotice && !(props.pages.settingsShortcut && props.pages.shortcutPlatform)}
                >
                  <ChevronRight class="agent-context-submenu-chevron size-4" aria-hidden="true" />
                </Show>
              </DropdownMenu.SubTrigger>
              <DropdownMenu.Portal>
                <DropdownMenu.SubContent class="ui-action-menu agent-context-menu" aria-label={t("app.rail.settings")}>
                  <DropdownMenu.Item onSelectAfterClose={openFromTrigger(props.pages.onSettings)}>
                    <span>{t("app.rail.settings")}</span>
                    {settingsHint()}
                  </DropdownMenu.Item>
                  <Show when={props.pages.onMobileApp}>
                    {(connect) => (
                      <DropdownMenu.Item onSelectAfterClose={() => connect()()}>
                        <span>{t("sidebar.mobileApp.title")}</span>
                      </DropdownMenu.Item>
                    )}
                  </Show>
                  <Show when={props.pages.onIndependent}>
                    {(open) => (
                      <DropdownMenu.Item onSelectAfterClose={() => open()()}>
                        <span>{t("composer.runOn.independentTitle")}</span>
                      </DropdownMenu.Item>
                    )}
                  </Show>
                </DropdownMenu.SubContent>
              </DropdownMenu.Portal>
            </DropdownMenu.Sub>
          </Show>
          {/* Help also holds community links. The Discord link is the Help one. */}
          <DropdownMenu.Sub
            overlap
            onOpenChange={(next: boolean) => {
              if (next) props.pages.help.onOpen?.();
            }}
          >
            <DropdownMenu.SubTrigger>
              <span>{t("app.help.label")}</span>
              <ChevronRight class="agent-context-submenu-chevron size-4" aria-hidden="true" />
            </DropdownMenu.SubTrigger>
            <DropdownMenu.Portal>
              <DropdownMenu.SubContent
                class="ui-action-menu agent-context-menu help-menu"
                aria-label={t("app.help.label")}
              >
                <HelpMenuItems {...props.pages.help} />
                <Show when={props.pages.onFollowX}>
                  {(open) => (
                    <>
                      <DropdownMenu.Separator />
                      <DropdownMenu.Item onSelectAfterClose={() => open()()}>
                        <XMark class="agent-context-icon size-4" />
                        <span>{t("sidebar.community.followX")}</span>
                      </DropdownMenu.Item>
                    </>
                  )}
                </Show>
              </DropdownMenu.SubContent>
            </DropdownMenu.Portal>
          </DropdownMenu.Sub>
          <Show when={props.pages.accountSwitcher || props.pages.onAddAccount || props.pages.onSignOut}>
            <DropdownMenu.Separator class="sidebar-footer-account-divider" />
            <AccountMenu
              actions={props.pages.accountSwitcher}
              current={account()}
              onAddAccount={props.pages.onAddAccount}
              onSignOut={props.pages.onSignOut}
            />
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
 * Minimalist updates icon beside Connect apps in the sidebar footer. Opens a popover defaulting
 * to Update all, with a quiet Details view for individual targets.
 */
function FooterUpdatesButton(props: { pages: SidebarPages; class?: string }) {
  return (
    <Show when={props.pages.updates}>
      {(updates) => (
        <SidebarUpdates
          app={updates().app}
          servers={updates().servers}
          onUpdateAll={updates().onUpdateAll}
          actionableCount={updates().actionableCount}
          updateAllNames={updates().updateAllNames}
          onOpen={updates().onOpen}
          class={props.class}
        />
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
        <FooterUpdatesButton pages={props.pages} />
        <ConnectAppsButton pages={props.pages} />
      </div>
    </div>
  );
}
