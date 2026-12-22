import { createEffect, createMemo, merge, untrack } from "solid-js";
import { actionToast } from "../../action-toast";
import { createScopeGuard } from "../../scope-lifetime";
import { MarketplaceDialogs } from "./MarketplaceDialogs";
import { createMarketplaceController, type MarketplaceControllerProps } from "./marketplace-controller";

export interface MarketplaceAppConnectProps extends Omit<MarketplaceControllerProps, "open" | "onOpenChange"> {
  /** The catalog slug or the saved HTTP row selected by the person in chat. */
  target: string | { serverId: string; mcpServerId: string };
  /** The connect step ended: the app connected, the person closed the dialog, or it failed with a toast. */
  onDone: () => void;
  /**
   * The app cannot connect from here, for example for a member of a joined server, or this client does
   * not have it. Its Marketplace page tells why.
   */
  onOpenPage: (appId: string) => void;
}

/**
 * Connect a catalog plugin or sign in to a saved MCP server from a chat card. The person
 * stays in the chat: the plugin's sign-in and approval dialog opens over it, and closes when the app
 * is connected or the person cancels. A failure shows as a toast. A connector, whose connect step is
 * on its page, still opens Marketplace.
 */
export function MarketplaceAppConnect(props: MarketplaceAppConnectProps) {
  const controllerProps = merge(props, {
    open: true,
    onOpenChange: (open: boolean) => {
      if (!open) props.onDone();
    },
  });
  const controller = createMarketplaceController(controllerProps);
  const model = controller.model;
  /** The step runs once. A later change of the app list does not start it again. */
  let started = false;
  const current = createScopeGuard();

  // The parent keys this component by the request. A saved row needs no catalog install.
  const target = props.target;
  const ready = createMemo(() => {
    if (typeof target !== "string") return controller.mcpServersRead(target.serverId);
    return controller.appStatesRead();
  });

  const start = () => {
    if (typeof target !== "string") {
      void controller.signInSavedMcp(target.mcpServerId).then(() => {
        if (current()) props.onDone();
      });
      return;
    }
    const app = model.apps().find((candidate) => candidate.id === target);
    if (app?.status === "connected") {
      props.onDone();
      return;
    }
    // The page tells why the app does not connect here, for example for a member of a joined server.
    if (app?.kind !== "plugin" || !model.canConnectApps()) {
      props.onOpenPage(target);
      return;
    }
    void model.connectApp(app).then(() => {
      // A closed connect dialog is the person's decision: it ends with no toast.
      const failure = untrack(model.error);
      const notice = untrack(model.notice);
      if (failure) actionToast.error(failure);
      else if (notice) actionToast.success(notice);
      props.onDone();
    });
  };

  // The callbacks read props in `untrack`: a conditional prop makes a memo when it is read, and a memo
  // made in an effect callback halts the UI.
  createEffect(ready, (loaded) => {
    if (!loaded || started) return;
    started = true;
    untrack(start);
  });
  /* The step waits for the host's MCP servers. When that read fails, it cannot start. */
  createEffect(
    () => model.error(),
    (failure) => {
      if (!failure || started) return;
      started = true;
      actionToast.error(failure);
      untrack(() => props.onDone());
    },
  );

  return <MarketplaceDialogs controller={controller} hostName={props.pluginHostName} relay={props.pluginSignInRelay} />;
}
