import type { ServerSummary } from "@pokebots/contracts/ipc";
import { RemoteCompatibilityScreen } from "@pokebots/ui/features/remote-desktop/RemoteCompatibilityScreen";
import { SidebarToggleProvider } from "@pokebots/ui/features/sidebar/SidebarToggle";
import type { JSX } from "@solidjs/web";
import { omit, type ParentProps, Show } from "solid-js";
import { shortcutPlatform } from "./features/shortcuts/shortcut-platform";
import { StandaloneToolPage } from "./features/window/StandaloneToolPage";
import { type WindowPage, windowPageKind } from "./features/window/window-page-context";
import { useLayout } from "./layout";
import { usePlatform } from "./platform";
import { WorkspaceLeftPanelResizer } from "./WorkspaceLeftPanelResizer";

type WorkspaceFrameProps = ParentProps<
  {
    /** Whether the sidebar is drawn compact. The web keeps it wide on a phone, where it is a full pane. */
    compact: boolean;
    /**
     * Whether the headers show the sidebar toggle. It is false for a window with no sidebar, and for the
     * web client on a phone, where the sidebar is a full pane.
     */
    sidebarToggle?: boolean | undefined;
    /** Set while the remote-desktop workspace covers the frame. */
    hidden?: boolean;
    /** A remote server this build cannot talk to. Its screen replaces the middle panes. */
    blockedServer: ServerSummary | null;
    onRetryServer: (serverId: string) => Promise<void>;
    /** What a header shows after the sidebar toggle while no sidebar is open. */
    closedSidebarNotice?: (() => JSX.Element) | undefined;
    /** The rails and the sidebar, in paint order. */
    left: JSX.Element;
    /** The page of the rail. A page of another kind than the agents covers the middle panes, and makes them inert. */
    windowPage: WindowPage;
    /** A page that covers the middle panes below the top row, or a modal over the window. */
    page?: JSX.Element;
    onCloseStandalone?: (() => void) | undefined;
    connection?: JSX.Element;
    initialLoading?: boolean;
    /** Dialogs and overlays after the panes. */
    after?: JSX.Element;
  } & Omit<JSX.HTMLAttributes<HTMLDivElement>, "children">
>;

/**
 * The application frame that the desktop shell and the web client share: the grid classes, the left
 * column width and its resizer, the compatibility screen, and the slot of the rail page. The panes come
 * from the caller, because the desktop reads them from its contexts and the web passes props.
 *
 * The order of the children is the paint order the stylesheet expects.
 */
export function WorkspaceFrame(props: WorkspaceFrameProps) {
  const platform = usePlatform();
  const layout = useLayout();
  const pageOpen = () => windowPageKind(props.windowPage) === "titled";
  const standalone = () => windowPageKind(props.windowPage) === "standalone";
  /** A modal page, such as the settings, shows over the panes, which stay as they were. */
  const modalOpen = () => windowPageKind(props.windowPage) === "modal";
  const rest = omit(
    props,
    "compact",
    "sidebarToggle",
    "closedSidebarNotice",
    "hidden",
    "blockedServer",
    "onRetryServer",
    "left",
    "windowPage",
    "page",
    "onCloseStandalone",
    "after",
    "children",
    "connection",
    "initialLoading",
    "class",
  );

  /** A closed sidebar takes no column: the chat or the page fills the window. */
  const toggle = () => {
    if (props.sidebarToggle === false) return undefined;
    const info = platform.appInfo();
    return {
      closed: props.compact,
      onToggle: () => (props.compact ? layout.expandSidebar() : layout.setSidebarClosed(true)),
      shortcutPlatform: info ? shortcutPlatform(info.platform) : undefined,
    };
  };

  return (
    <div
      {...rest}
      ref={platform.setAppFrameElement}
      data-window-page={props.windowPage}
      data-window-page-kind={windowPageKind(props.windowPage)}
      class={[
        "app-frame",
        props.class,
        {
          "app-frame-flat": true,
          "app-frame-sidebar-compact": props.compact,
          "app-frame-sidebar-closed": layout.sidebarClosed(),
          "app-frame-edge": platform.appInfo() !== null,
          "app-frame-with-server-rail": layout.serverRailVisible(),
          "app-frame-page-open": pageOpen(),
          "app-frame-platform-darwin": platform.appInfo()?.platform === "darwin",
        },
      ]}
      aria-hidden={props.hidden ? "true" : undefined}
      style={`--left-panel-width: ${props.compact ? 0 : layout.leftPanelWidth()}px`}
    >
      <SidebarToggleProvider value={toggle} closedNotice={props.closedSidebarNotice}>
        {props.left}
        <WorkspaceLeftPanelResizer />
        <div
          class="app-frame-panes server-connection-workspace"
          inert={pageOpen() || standalone()}
          aria-hidden={pageOpen() || standalone() ? "true" : undefined}
        >
          {props.connection}
          <div class="server-connection-content" hidden={props.initialLoading && !props.blockedServer}>
            <Show when={props.blockedServer} keyed fallback={props.children}>
              {(server) => <RemoteCompatibilityScreen server={server} onRetry={() => props.onRetryServer(server.id)} />}
            </Show>
          </div>
        </div>
        <Show when={pageOpen()}>
          <div class="conversation-panel window-page">{props.page}</div>
        </Show>
        <Show when={standalone()}>
          <StandaloneToolPage onClose={props.onCloseStandalone}>{props.page}</StandaloneToolPage>
        </Show>
        <Show when={modalOpen()}>{props.page}</Show>
        {props.after}
      </SidebarToggleProvider>
    </div>
  );
}
