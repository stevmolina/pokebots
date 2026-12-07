import { Brain, Button, Check, LogIn, MessageSquare, Monitor, Text, TriangleAlert } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { Dynamic } from "@solidjs/web";
import { For, Match, Show, Switch } from "solid-js";
import { LogoTile } from "../settings/IntegrationLayout";
import { AppMark } from "./MarketplaceParts";
import {
  BUILT_IN_NAME,
  BUILT_IN_TAGLINE,
  type BuiltInId,
  builtInOfApp,
  builtInReasonKey,
  type MarketplaceBuiltIn,
  type MarketplaceBuiltIns,
  shownBuiltIns,
} from "./marketplace-built-ins";
import type { MarketplaceApp } from "./marketplace-model";

const BUILT_IN_ICON = { brain: Brain, rooms: MessageSquare, computer: Monitor } as const;

/** The logo of a built-in integration: its catalog app's icon when the catalog has one, else its page icon. */
function BuiltInMark(props: { id: BuiltInId; apps: readonly MarketplaceApp[] }) {
  const app = () => props.apps.find((entry) => entry.kind === "plugin" && builtInOfApp(entry) === props.id);
  return (
    <Show when={app()} keyed fallback={<Dynamic component={BUILT_IN_ICON[props.id]} aria-hidden="true" />}>
      {(entry) => <AppMark app={entry} />}
    </Show>
  );
}

/**
 * The line under the name: what the integration does, or why it does not work now. A server's owner
 * signs the server in, so a member of a joined server reads who can turn it on.
 */
export function BuiltInLine(props: { entry: MarketplaceBuiltIn; remote: boolean }) {
  const { t, format } = useText();
  return (
    <Switch fallback={t(BUILT_IN_TAGLINE[props.entry.id])}>
      <Match when={props.entry.state === "signedOut"}>
        {t(props.remote ? "marketplace.builtIn.signedOutRemote" : "marketplace.builtIn.signedOutLocal")}
      </Match>
      <Match when={props.entry.state === "error"}>
        <Show when={props.entry.failedAt} fallback={t(builtInReasonKey(props.entry.reason))}>
          {(at) =>
            t("marketplace.builtIn.failedAt", {
              reason: t(builtInReasonKey(props.entry.reason)),
              time: format.date(at(), { timeStyle: "short" }),
            })
          }
        </Show>
      </Match>
      <Match when={props.entry.state === "unavailable"}>
        {t(props.remote ? "marketplace.builtIn.unavailableRemote" : "marketplace.builtIn.unavailableLocal")}
      </Match>
    </Switch>
  );
}

/**
 * The state of one built-in integration: "Connected", "Sign in to Pokebots", or "Reconnect" after a
 * failure. Without a sign-in here (a joined server, whose owner signs in), the state is a quiet word.
 */
export function BuiltInState(props: { entry: MarketplaceBuiltIn; onSignIn?: (() => void) | undefined }) {
  const { t } = useText();
  return (
    <Switch>
      <Match when={props.entry.state === "connected"}>
        <span class="marketplace-done marketplace-built-in-connected">
          <Check aria-hidden="true" />
          {t("marketplace.app.connected")}
        </span>
      </Match>
      <Match when={props.entry.state === "signedOut"}>
        <Show
          when={props.onSignIn}
          fallback={
            <Text as="span" variant="body-sm" tone="muted" class="marketplace-built-in-quiet">
              {t("marketplace.builtIn.signedOut")}
            </Text>
          }
        >
          {(signIn) => (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              class="marketplace-app-action"
              onClick={() => signIn()()}
            >
              <LogIn aria-hidden="true" />
              {t("marketplace.builtIn.signIn")}
            </Button>
          )}
        </Show>
      </Match>
      <Match when={props.entry.state === "error"}>
        <Show
          when={props.onSignIn}
          fallback={
            <span class="marketplace-built-in-error">
              <TriangleAlert aria-hidden="true" />
              {t("marketplace.builtIn.error")}
            </span>
          }
        >
          {(signIn) => (
            <Button type="button" variant="outline" size="sm" class="marketplace-app-action" onClick={() => signIn()()}>
              <TriangleAlert aria-hidden="true" />
              {t("marketplace.app.reconnect")}
            </Button>
          )}
        </Show>
      </Match>
    </Switch>
  );
}

/** One built-in integration as an app row. The row opens the integration's page when it has one here. */
function BuiltInRow(props: {
  builtIns: MarketplaceBuiltIns;
  entry: MarketplaceBuiltIn;
  apps: readonly MarketplaceApp[];
}) {
  const { t } = useText();
  const name = () => t(BUILT_IN_NAME[props.entry.id]);
  const open = () => (props.builtIns.canOpen(props.entry.id) ? props.builtIns.open : undefined);
  return (
    <li class="marketplace-app-row marketplace-built-in-row" data-state={props.entry.state}>
      <Show when={open()}>
        {(go) => (
          <Button
            type="button"
            variant="ghost"
            class="marketplace-app-row-hit"
            data-cuelume-tap="navigate"
            aria-label={t("marketplace.open", { name: name() })}
            onClick={() => go()(props.entry.id)}
          />
        )}
      </Show>
      <LogoTile>
        <BuiltInMark id={props.entry.id} apps={props.apps} />
      </LogoTile>
      <span class="marketplace-app-row-copy">
        <span class="marketplace-app-row-name">{name()}</span>
        <span class="marketplace-app-row-tagline">
          <BuiltInLine entry={props.entry} remote={props.builtIns.remote()} />
        </span>
      </span>
      <span class="marketplace-app-row-status">
        <BuiltInState entry={props.entry} onSignIn={props.builtIns.signIn} />
      </span>
    </li>
  );
}

/**
 * "Built in": Second Brain, Rooms and Agent Computer, which every agent gets through the Pokebots account.
 * The section is absent when the host has no account integrations, or while its status is not read.
 */
export function BuiltInSection(props: { builtIns: MarketplaceBuiltIns; apps: readonly MarketplaceApp[] }) {
  const { t } = useText();
  const items = () => shownBuiltIns(props.builtIns.items());
  return (
    <Show when={items().length > 0}>
      <section class="marketplace-app-group marketplace-built-in" aria-labelledby="marketplace-apps-built-in">
        <div class="marketplace-built-in-head">
          <h4 id="marketplace-apps-built-in" class="marketplace-app-group-title">
            {t("marketplace.builtIn.title")}
          </h4>
          <Text as="p" variant="body-sm" tone="muted">
            {t("marketplace.builtIn.description")}
          </Text>
        </div>
        <ul class="marketplace-app-list">
          <For each={items()} keyed={(entry) => entry.id}>
            {(entry) => <BuiltInRow builtIns={props.builtIns} entry={entry()} apps={props.apps} />}
          </For>
        </ul>
      </section>
    </Show>
  );
}
