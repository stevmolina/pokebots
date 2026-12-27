import { Button, MotionTooltip, PanelLeft } from "@pokebots/ui";
import type { JSX } from "@solidjs/web";
import { createContext, type ParentProps, Show, useContext } from "solid-js";
import { useText } from "../../text";
import { ShortcutLabel } from "../shortcuts/ShortcutHint";
import type { ShortcutPlatform } from "../shortcuts/shortcut-registry";

/**
 * The sidebar toggle that sits first in the header of every chat and page. The app frame provides it,
 * so the button stays in one place whether the sidebar is open or closed. Without a provider (a
 * phone layout, a story, a window with no sidebar) the headers show no button.
 */
export interface SidebarToggleValue {
  /** Whether the sidebar is shut: hidden by the user, or too wide for the window. */
  closed: boolean;
  onToggle: () => void;
  shortcutPlatform?: ShortcutPlatform | undefined;
}

const SidebarToggleContext = createContext<() => SidebarToggleValue | undefined>(() => undefined, {
  name: "SidebarToggle",
});

/**
 * Draws what the open sidebar shows at its foot, for a header whose sidebar is closed or missing.
 * The default is null: with an undefined default, a header without the provider throws.
 */
const SidebarClosedNoticeContext = createContext<(() => JSX.Element) | null>(null, {
  name: "SidebarClosedNotice",
});

export function SidebarToggleProvider(
  props: ParentProps<{
    value: () => SidebarToggleValue | undefined;
    closedNotice?: (() => JSX.Element) | undefined;
  }>,
) {
  return (
    <SidebarToggleContext value={props.value}>
      <SidebarClosedNoticeContext value={props.closedNotice ?? null}>{props.children}</SidebarClosedNoticeContext>
    </SidebarToggleContext>
  );
}

/**
 * The button for the first place of a header. It draws nothing where there is no sidebar to toggle.
 * The notice comes after it while no sidebar is open, so it has its own place in the header.
 */
export function SidebarToggleButton() {
  const toggle = useContext(SidebarToggleContext);
  const closedNotice = useContext(SidebarClosedNoticeContext);
  return (
    <>
      <ToggleButton toggle={toggle} />
      <Show when={toggle()?.closed !== false}>{closedNotice?.()}</Show>
    </>
  );
}

function ToggleButton(props: { toggle: () => SidebarToggleValue | undefined }) {
  const { t } = useText();
  return (
    <Show when={props.toggle()}>
      {(value) => {
        const label = () => t(value().closed ? "sidebar.topbar.expand" : "sidebar.topbar.collapse");
        return (
          <MotionTooltip
            content={<ShortcutLabel label={label()} shortcut="toggleSidebar" platform={value().shortcutPlatform} />}
          >
            <Button
              variant="ghost"
              size="icon-sm"
              type="button"
              class="sidebar-header-toggle no-drag"
              aria-label={label()}
              aria-controls="agent-sidebar"
              aria-expanded={value().closed ? "false" : "true"}
              onClick={() => value().onToggle()}
            >
              <PanelLeft aria-hidden="true" />
            </Button>
          </MotionTooltip>
        );
      }}
    </Show>
  );
}
