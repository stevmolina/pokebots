import { SIDEBAR_UNASSIGNED_SECTION_ID } from "@pokebots/contracts/ipc";

/**
 * The order of the chat list under Working and Done: Settled, the top folders and "No folder". The layout of
 * the server holds the order of the folders only, so each device saves the places of the other two.
 */

/** The colon keeps this id apart from the section ids that the layout makes. */
export const SIDEBAR_SETTLED_SECTION_ID = "chat-section:settled";

/** The sections that the app makes, in their first order. The user moves them, but no server knows their place. */
const BUILT_IN_SECTION_IDS: readonly string[] = [
  SIDEBAR_SETTLED_SECTION_ID,
  SIDEBAR_UNASSIGNED_SECTION_ID,
];

export function isSidebarBuiltInSection(sectionId: string): boolean {
  return BUILT_IN_SECTION_IDS.includes(sectionId);
}

/**
 * The top sections in view order. `folderIds` has the folders in the order of the layout, and they always
 * show in that order: `saved` only says between which folders the other sections go.
 */
export function sidebarTopOrder(saved: readonly string[], folderIds: readonly string[]): string[] {
  const order = [...new Set(saved)].filter((id) => isSidebarBuiltInSection(id) || folderIds.includes(id));
  // Settled starts over the folders, and "No folder" after them.
  if (!order.includes(SIDEBAR_SETTLED_SECTION_ID)) order.unshift(SIDEBAR_SETTLED_SECTION_ID);
  if (!order.includes(SIDEBAR_UNASSIGNED_SECTION_ID)) order.push(SIDEBAR_UNASSIGNED_SECTION_ID);
  for (const [index, id] of folderIds.entries()) {
    if (order.includes(id)) continue;
    const previous = folderIds[index - 1];
    const next = folderIds.find((other) => order.includes(other)) ?? SIDEBAR_UNASSIGNED_SECTION_ID;
    order.splice(previous === undefined ? order.indexOf(next) : order.indexOf(previous) + 1, 0, id);
  }
  const folders = [...folderIds];
  return order.map((id) => (isSidebarBuiltInSection(id) ? id : (folders.shift() ?? id)));
}
