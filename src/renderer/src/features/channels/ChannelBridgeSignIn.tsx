import { Button } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { Show } from "solid-js";
import { useChannels } from "./channels-context";

/** `inline` is the one quiet line above the composer of a shared room. */
export function ChannelBridgeSignIn(props: { serverId: string | undefined; onOpen?: () => void; inline?: boolean }) {
  const channels = useChannels();
  const { t } = useText();
  return (
    <div
      class={props.inline ? "channel-wait-note shared-sign-in" : "bridged-dialog-section channel-bridge-sign-in"}
      role="status"
    >
      <p class={props.inline ? undefined : "bridged-settings-copy"}>{t("channel.bridge.notConnected")}</p>
      <Show when={props.serverId ? channels.bridgeConnectAction(props.serverId) : undefined}>
        {(connect) => (
          <Button
            type="button"
            size="sm"
            variant={props.inline ? "link" : undefined}
            onClick={() => {
              const open = connect();
              props.onOpen?.();
              open();
            }}
          >
            {t("rooms.signIn")}
          </Button>
        )}
      </Show>
    </div>
  );
}
