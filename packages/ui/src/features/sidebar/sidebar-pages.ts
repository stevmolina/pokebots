import type { AppTextKey, AppTranslate } from "@pokebots/i18n";
import {
  Brain,
  BriefcaseBusiness,
  CalendarClock,
  ChartArea,
  GalleryVerticalEnd,
  MessageCircle,
  MessageSquare,
  Monitor,
  Server,
  Sparkles,
  Store,
  Waypoints,
  Workflow,
} from "@pokebots/ui";
import type { GlobalSearchAction } from "../../components/global-search-model";
import type { AccountUsageProviderRow } from "../account/account-usage-view";
import type { ShortcutPlatform } from "../shortcuts/shortcut-registry";
import type { HelpMenuProps } from "../updates/HelpMenu";
import type { SidebarUpdatesModel } from "../updates/SidebarUpdates";

/**
 * The pages that the chat sidebar opens. "chats" is the agents page with the chat list. "routines"
 * is the same page with the routine canvas of the open agent in the middle.
 */
export type SidebarPage =
  | "chats"
  | "routines"
  | "workflows"
  | "tasks"
  | "schedule"
  | "usage"
  | "library"
  | "rooms"
  | "brain"
  | "machines"
  | "crm"
  | "marketplace"
  | "settings";

/** The pages that the user can pin to the pill of the sidebar, in pill order. Chats always shows. */
export const SIDEBAR_PINNABLE_PAGES = [
  "routines",
  "workflows",
  "tasks",
  "schedule",
  "usage",
  "library",
  "machines",
] as const satisfies readonly SidebarPage[];
export type SidebarPinnablePage = (typeof SIDEBAR_PINNABLE_PAGES)[number];

/** The answer of one custom agent to its usage prompt. Pokebots cannot read a percent from it. */
export interface SidebarCustomAgentUsage {
  id: string;
  name: string;
  text: string;
}

/**
 * The pages, the provider usage and the account switch of the chat sidebar. They took the place of
 * the page rail, so the sidebar stays on every page.
 */
export interface SidebarPages {
  /** The page on screen, or `null` while a page that the sidebar does not open shows. */
  current: SidebarPage | null;
  /** The pages that show as pill buttons. The More menu has all pages, and pins them in Customize pill. */
  pinned: readonly SidebarPinnablePage[];
  onPinChange: (page: SidebarPinnablePage, pinned: boolean) => void;
  /** The plan limits of each provider account. Each one with a reported window shows as rings. */
  usageRows: readonly AccountUsageProviderRow[];
  /** The answers of the custom agents on this computer that have a usage prompt. Absent on the web. */
  customAgentUsage?: readonly SidebarCustomAgentUsage[] | undefined;
  onChats: () => void;
  /** Absent when the server has no routines. */
  onRoutines?: (() => void) | undefined;
  /** Absent when the server has no workflows. */
  onWorkflows?: (() => void) | undefined;
  /** Absent where there is no schedule page. */
  onSchedule?: ((button: HTMLElement) => void) | undefined;
  onUsage: (button: HTMLElement) => void;
  /** Absent where the server keeps no files, such as the web client. */
  onLibrary?: ((button: HTMLElement) => void) | undefined;
  /** Every connected server with its agents. Absent where the app knows one server only, such as the web client. */
  onComputers?: ((button?: HTMLElement) => void) | undefined;
  onMachines?: ((button: HTMLElement) => void) | undefined;
  /** Absent where the server has no Rooms page: a joined server that is older or that the user cannot administer. */
  onRooms?: ((button?: HTMLElement) => void) | undefined;
  /** Absent where the host has no Brain route, or where this computer cannot open one. */
  onBrain?: ((button?: HTMLElement) => void) | undefined;
  /** Opens Server Settings > Providers. Absent when this account cannot manage the providers. */
  onProviders?: ((button: HTMLElement) => void) | undefined;
  /** Opens the CRM. Absent for a member, an older host, or while the CRM is off in Server Settings. */
  onCrm?: ((button: HTMLElement) => void) | undefined;
  /** Absent while Marketplace cannot open. */
  onMarketplace?: (() => void) | undefined;
  onSettings: (button: HTMLElement) => void;
  /** A notice for Settings, such as an update, when no other place shows it. A dot marks More. */
  settingsNotice?: string | undefined;
  /** The Help submenu of More. */
  help: Omit<HelpMenuProps, "triggerClass">;
  /** Collapses the sidebar to the face dock. */
  onCollapse: () => void;
  /** The keyboard of the device, so the buttons name their shortcut keys. Absent until it is known. */
  shortcutPlatform?: ShortcutPlatform | undefined;
  /** The signed-in account, for the profile button of the sidebar footer. Absent where the app has none. */
  account?: { name: string | null; email: string; avatarUrl: string | null } | undefined;
  /** The signed-in account's public invite code, when a Rooms host makes it available. */
  accountRoomsCode?: string | null | undefined;
  /** Reads the linked profile on demand when the avatar menu opens. */
  onOpenAccountMenu?: (() => void) | undefined;
  /** Opens the plans. Absent where the plan cannot change here. */
  onUpgrade?: (() => void) | undefined;
  /** Shows how to get the mobile app. It sits in the Settings submenu of the profile menu. */
  onMobileApp?: (() => void) | undefined;
  /** Opens the Pokebots account on X. It sits in the Help submenu of the profile menu. */
  onFollowX?: (() => void) | undefined;
  /** Opens the Independent servers sheet. It sits in the Settings submenu. */
  onIndependent?: (() => void) | undefined;
  /** Signs in with another account. */
  accountSwitcher?:
    | {
        listSavedAccounts: () => Promise<Array<{ id: string; email: string; name: string | null }>>;
        switchAccount: (id: string) => Promise<void>;
        addAccount: () => void;
      }
    | undefined;
  onAddAccount?: (() => void) | undefined;
  /** Signs out of the account. */
  onSignOut?: (() => void) | undefined;
  /** Whether ⌘, opens Settings here, so the Settings item names the key. The web client has no such key. */
  settingsShortcut?: boolean | undefined;
  /** Unified app and server updates trigger shown beside Connect apps in the sidebar footer. */
  updates?: SidebarUpdatesModel | undefined;
}

/** One page that the account menu and the command palette open. */
export interface AccountMenuPage {
  id: string;
  label: string;
  icon: typeof Brain;
  /** `main` pages show in Go to. `more` pages show one step down, under More. */
  place: "main" | "more";
  open: (button: HTMLElement) => void;
}

/**
 * The pages of the account menu, in menu order. Go to keeps the daily pages: Chats, Routines, Library and
 * Machines. The other pages also have a place of their own (the Weekly usage row, the apps button, the
 * Machines page, Server Settings, the command palette), and More lists them so that no page goes away.
 * A page that this server or client cannot open is absent.
 */
export function accountMenuPages(pages: SidebarPages, t: AppTranslate): AccountMenuPage[] {
  const list: AccountMenuPage[] = [];
  const add = (
    id: string,
    label: AppTextKey,
    icon: typeof Brain,
    place: AccountMenuPage["place"],
    open: ((button: HTMLElement) => void) | undefined,
  ) => {
    if (open) list.push({ id, label: t(label), icon, place, open });
  };
  add("chats", "sidebar.pill.chats", MessageCircle, "main", () => pages.onChats());
  const routines = pages.onRoutines;
  add("routines", "sidebar.view.routines", Workflow, "main", routines && (() => routines()));
  add("library", "app.rail.library", GalleryVerticalEnd, "main", pages.onLibrary);
  add("machines", "app.rail.machines", Server, "main", pages.onMachines);
  const workflows = pages.onWorkflows;
  add("workflows", "app.rail.workflows", Waypoints, "more", workflows && (() => workflows()));
  add("schedule", "app.rail.schedule", CalendarClock, "more", pages.onSchedule);
  add("usage", "app.rail.usage", ChartArea, "more", pages.onUsage);
  add("computers", "server.computers.title", Monitor, "more", pages.onComputers);
  add("rooms", "rooms.title", MessageSquare, "more", pages.onRooms);
  add("brain", "app.rail.brain", Brain, "more", pages.onBrain);
  add("providers", "app.rail.providers", Sparkles, "more", pages.onProviders);
  add("crm", "app.rail.crm", BriefcaseBusiness, "more", pages.onCrm);
  const marketplace = pages.onMarketplace;
  add("marketplace", "app.rail.marketplace", Store, "more", marketplace && (() => marketplace()));
  return list;
}

/**
 * The pages of the account menu as command palette actions, so ⌘K finds each page by its name. `skip`
 * names the pages that the palette already lists in another form. `opener` is the element that the
 * page opens from, such as the element that had focus before the palette opened.
 */
export function accountMenuPageActions(
  pages: SidebarPages,
  t: AppTranslate,
  options: { skip?: readonly string[]; opener: () => HTMLElement | null },
): GlobalSearchAction[] {
  return accountMenuPages(pages, t)
    .filter((page) => page.id !== "chats" && !options.skip?.includes(page.id))
    .map((page) => ({
      id: `page:${page.id}`,
      label: page.label,
      detail: t("sidebar.footer.goTo"),
      group: "actions",
      icon: page.icon,
      run: () => page.open(options.opener() ?? document.body),
    }));
}
