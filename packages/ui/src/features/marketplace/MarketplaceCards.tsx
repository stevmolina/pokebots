import {
  Alert,
  AlertActions,
  AlertContent,
  AlertDescription,
  AlertIcon,
  AlertTitle,
  Button,
  Info,
  Plus,
  Trash2,
  TriangleAlert,
} from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createSignal, Show } from "solid-js";
import { AppLogo, Done } from "./MarketplaceParts";
import { activeBuiltInOf, BUILT_IN_NAME, type MarketplaceBuiltIn, replacedByBuiltIn } from "./marketplace-built-ins";
import { customServerStatus, type MarketplaceApp, pluginNeedsMac } from "./marketplace-model";
import type { MarketplaceScope } from "./marketplace-view";
import { RemoveServerDialog } from "./RemoveServerDialog";

/** "1,204 installs", in the reader's number format. */
export function useInstalls() {
  const { t, format } = useText();
  return (count: number) => t("marketplace.installs", { count, installs: format.number(count) });
}

/**
 * "Connect", or "Reconnect" for an app that needs attention. A connected app shows "Connected" in a
 * list; its page shows the status in the header instead. A connect removes this button, so
 * `onConnected` gives the focus a new place.
 */
export function AppAction(props: {
  scope: MarketplaceScope;
  app: MarketplaceApp;
  size?: "sm";
  /**
   * In a list, the button has an icon: a plus, or a warning for an app that needs attention. A
   * connected app shows "Connected" there. The app page header uses the filled button, and its status
   * already says "Connected".
   */
  variant?: "default";
  /** Outside the app's own page the button says which app: "Connect Linear". */
  named?: boolean;
  onConnected?: () => void;
}) {
  const { t } = useText();
  const model = () => props.scope.model;
  const attention = () => props.app.status === "attention";
  const list = () => props.size !== undefined && props.variant === undefined;
  /** The app has not read yet whether this account can connect apps on the joined server. */
  const checking = () => props.app.kind === "plugin" && model().appsBlocked?.()?.reason === "checking";
  /** The app of a plugin whose server refused its saved sign-in. The button then signs in to it again. */
  const refused = () => {
    const app = props.app;
    return app.kind === "plugin" ? app.plugin.apps.find((entry) => app.connections[entry.id]?.signInNeeded) : undefined;
  };
  const label = () => {
    const app = refused();
    if (app) return t("marketplace.app.signInTitle", { name: app.name });
    return attention()
      ? t("marketplace.app.reconnectNamed", { name: props.app.name })
      : t("marketplace.app.connectNamed", { name: props.app.name });
  };
  /** The short text of the button, when it does not name the app. */
  const shortLabel = () => {
    if (refused()) return t("provider.account.signInAgain");
    return attention() ? t("marketplace.app.reconnect") : t("marketplace.app.connect");
  };
  const connect = () => {
    const app = props.app;
    /* A connector's page owns its dialogs: the GitHub device code, a password manager's setup. A
       connector with a one-click connect starts it there. One that needs attention opens its page, which
       says what to fix. A connector shows "idle" before its first read, so it connects only after it. */
    if (app.kind === "connector") {
      const view = props.scope.nav.state.stack.at(-1);
      if (view?.kind !== "app" || view.id !== app.id) props.scope.nav.go({ kind: "app", id: app.id });
      const connector = model().connector(app.connector);
      if (app.status === "idle" && connector?.ready()) connector.connect?.();
      return;
    }
    if (app.kind !== "plugin") return;
    // An app whose server refused its sign-in signs in again; nothing else of the plugin changes.
    const entry = refused();
    const done = entry ? model().reconnectApp(app, entry.id) : model().connectApp(app);
    void done.then((connected) => {
      if (connected) props.onConnected?.();
    });
  };
  const variant = () => {
    if (props.variant) return props.variant;
    if (!props.size) return "default";
    return attention() ? "outline" : "secondary";
  };
  /* A catalog app that the host does not hold, while the host gives agents the same server built in:
     there is nothing to connect. */
  const builtIn = () => (props.app.status === "idle" ? activeBuiltInOf(model().builtIns, props.app) : undefined);
  return (
    <Show when={builtIn()} keyed fallback={connectAction()}>
      {(entry) => <BuiltInDone entry={entry} />}
    </Show>
  );
  function connectAction() {
    return (
      <Show
        when={props.app.status !== "connected"}
        fallback={
          <Show when={list()}>
            <Done>{t(props.app.kind === "custom" ? customServerStatus(props.app) : "marketplace.app.connected")}</Done>
          </Show>
        }
      >
        {/* A custom server is turned on on its own page, not here. The Apps tab lists only the
          connectors that this account can connect. While the app reads what a joined server serves,
          the app page shows Connect as busy; a list leaves it out. */}
        <Show
          when={
            props.app.kind === "connector" ||
            (props.app.kind === "plugin" &&
              !pluginNeedsMac(model(), props.app.plugin) &&
              (model().canConnectApps() || (!list() && checking())))
          }
        >
          <Button
            type="button"
            variant={variant()}
            size={props.size}
            class={list() ? "marketplace-app-action" : undefined}
            data-status={props.app.status}
            loading={model().appBusy(props.app.id) || props.app.status === "connecting" || checking()}
            aria-label={label()}
            onClick={connect}
          >
            <Show when={list() && !model().appBusy(props.app.id) && props.app.status !== "connecting"}>
              <Show when={attention()} fallback={<Plus aria-hidden="true" />}>
                <TriangleAlert aria-hidden="true" />
              </Show>
            </Show>
            {props.named ? label() : shortLabel()}
          </Button>
        </Show>
      </Show>
    );
  }
}

/** "Built in · Connected": the host gives the app's server to every agent through the Pokebots account. */
function BuiltInDone(props: { entry: MarketplaceBuiltIn }) {
  const { t } = useText();
  return (
    <Done>
      {props.entry.state === "connected" ? t("marketplace.builtIn.connected") : t("marketplace.builtIn.title")}
    </Done>
  );
}

/** A connect moves the app into "Your apps", and the button is then gone. The row keeps the focus. */
function focusRow(label: string) {
  requestAnimationFrame(() =>
    document
      .querySelector<HTMLElement>(`.skills-marketplace .marketplace-app-row-hit[aria-label="${CSS.escape(label)}"]`)
      ?.focus(),
  );
}

/**
 * The note and the Remove action of a saved app that a built-in integration replaces. A catalog app
 * asks with its own disconnect dialog, and a custom server with the remove dialog of its page. Nothing
 * is removed without the person.
 */
export function BuiltInDuplicate(props: { scope: MarketplaceScope; app: MarketplaceApp; size?: "sm" }) {
  const { t } = useText();
  const model = () => props.scope.model;
  const [confirm, setConfirm] = createSignal(false);
  const remove = () => {
    const app = props.app;
    if (app.kind === "plugin") model().disconnectApp(app);
    else if (app.kind === "custom") setConfirm(true);
  };
  return (
    <Show when={model().canConnectApps()}>
      <Button
        type="button"
        variant="outline"
        size={props.size ?? "sm"}
        class="marketplace-app-action"
        aria-label={t("marketplace.builtIn.removeNamed", { name: props.app.name })}
        loading={model().appBusy(props.app.id)}
        onClick={remove}
      >
        <Trash2 aria-hidden="true" />
        {t("marketplace.app.remove.action")}
      </Button>
      <Show when={props.app.kind === "custom" ? props.app : undefined}>
        {(custom) => (
          <RemoveServerDialog scope={props.scope} app={custom()} open={confirm()} onClose={() => setConfirm(false)} />
        )}
      </Show>
    </Show>
  );
}

/** "Replaced by built-in Second Brain", or "Also available built in" for Agent Computer. */
export function builtInDuplicateNote(t: ReturnType<typeof useText>["t"], entry: MarketplaceBuiltIn): string {
  /* The Agent Computer MCP server also has desktop control (click, type), which the built-in
     `computer_*` tools do not have, so the built-in tools do not replace it. */
  return entry.id === "computer"
    ? t("marketplace.builtIn.alsoBuiltIn")
    : t("marketplace.builtIn.replaced", { name: t(BUILT_IN_NAME[entry.id]) });
}

/**
 * The notice on the page of a saved app that a built-in integration replaces: agents use the built-in
 * one, and the saved row can go.
 */
export function BuiltInDuplicateAlert(props: { scope: MarketplaceScope; app: MarketplaceApp }) {
  const { t } = useText();
  return (
    <Show when={replacedByBuiltIn(props.scope.model.builtIns, props.app)} keyed>
      {(entry) => (
        <Alert tone="neutral" class="marketplace-built-in-alert">
          <AlertIcon>
            <Info />
          </AlertIcon>
          <AlertContent>
            <AlertTitle>{builtInDuplicateNote(t, entry)}</AlertTitle>
            <AlertDescription>
              {t(
                entry.id === "computer"
                  ? "marketplace.builtIn.alsoBuiltInDescription"
                  : "marketplace.builtIn.replacedDescription",
                {
                  name: t(BUILT_IN_NAME[entry.id]),
                },
              )}
            </AlertDescription>
          </AlertContent>
          <AlertActions>
            <BuiltInDuplicate scope={props.scope} app={props.app} />
          </AlertActions>
        </Alert>
      )}
    </Show>
  );
}

/** An app in the list: its logo, name and one line, and its status. The row opens the app page. */
export function AppRow(props: { scope: MarketplaceScope; app: MarketplaceApp }) {
  const { t } = useText();
  const open = () => t("marketplace.open", { name: props.app.name });
  const replaced = () => replacedByBuiltIn(props.scope.model.builtIns, props.app);
  return (
    <li class="marketplace-app-row" data-replaced={replaced() ? "" : undefined}>
      <Button
        type="button"
        variant="ghost"
        class="marketplace-app-row-hit"
        data-cuelume-tap="navigate"
        aria-label={open()}
        onClick={() => props.scope.nav.go({ kind: "app", id: props.app.id })}
      />
      <AppLogo app={props.app} />
      <span class="marketplace-app-row-copy">
        <span class="marketplace-app-row-name">{props.app.name}</span>
        <Show when={replaced()} keyed fallback={<span class="marketplace-app-row-tagline">{props.app.tagline}</span>}>
          {(entry) => (
            <span class="marketplace-app-row-tagline marketplace-app-row-replaced">
              {builtInDuplicateNote(t, entry)}
            </span>
          )}
        </Show>
      </span>
      <span class="marketplace-app-row-status">
        <Show
          when={replaced()}
          fallback={<AppAction scope={props.scope} app={props.app} size="sm" onConnected={() => focusRow(open())} />}
        >
          <BuiltInDuplicate scope={props.scope} app={props.app} />
        </Show>
      </span>
    </li>
  );
}
