import type { DrawerToolId } from "@/features/servers/model/drawer-tools";

/** The cards of the menu sheet that hold tools, in their order. Server settings ends the last one. */
const MENU_SECTIONS = ["work", "tools", "machineSettings"] as const;
export type MenuSection = (typeof MENU_SECTIONS)[number];

/** The card of each tool: what the person works on, the tools of the machine, and its settings. */
const SECTION_OF: Record<DrawerToolId, MenuSection> = {
  tasks: "work",
  rooms: "work",
  routines: "work",
  workflows: "tools",
  marketplace: "tools",
  library: "tools",
  brain: "tools",
  remoteDesktop: "tools",
  usage: "machineSettings",
  members: "machineSettings",
  providers: "machineSettings",
};

/**
 * The tools of each card of the menu, in the order that the person gave them. `available` is every
 * tool of the open server in that order; `hidden` the unpinned ones, which show only while editing.
 */
export function menuSectionOrder(
  available: readonly DrawerToolId[],
  hidden: readonly DrawerToolId[],
): { section: MenuSection; ids: DrawerToolId[] }[] {
  return MENU_SECTIONS.map((section) => ({
    section,
    ids: available.filter((id) => SECTION_OF[id] === section && !hidden.includes(id)),
  }));
}

/**
 * The order of `available` after `id` swaps places with its neighbour in its own card. The other
 * tools keep their places. Unchanged when the tool is already at that end of its card.
 */
export function moveMenuTool(
  available: readonly DrawerToolId[],
  cardIds: readonly DrawerToolId[],
  id: DrawerToolId,
  step: -1 | 1,
): DrawerToolId[] {
  const target = cardIds[cardIds.indexOf(id) + step];
  const order = [...available];
  if (target === undefined || !order.includes(id) || !order.includes(target)) return order;
  const from = order.indexOf(id);
  const to = order.indexOf(target);
  order[from] = target;
  order[to] = id;
  return order;
}
