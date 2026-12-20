import { SidebarChat } from "./SidebarChat";
import { SidebarDialogs } from "./SidebarDialogs";
import { SidebarFrame } from "./SidebarFrame";
import { createSidebarScope, SidebarScopeContext } from "./sidebar-scope";
import type { SidebarProps } from "./sidebar-types";

export function Sidebar(props: SidebarProps) {
  const scope = createSidebarScope(props);
  return (
    <SidebarScopeContext value={scope}>
      <SidebarFrame compact={props.compact} chat>
        <SidebarChat pages={props.pages} />
        <SidebarDialogs />
      </SidebarFrame>
    </SidebarScopeContext>
  );
}
