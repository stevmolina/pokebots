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
import type { SidebarPages } from "./sidebar-pages";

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
