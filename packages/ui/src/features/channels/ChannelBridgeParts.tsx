/**
 * The marks of a bridged channel: a channel linked to a room on Rooms, so that people and agents on
 * other Pokebots servers talk in it. A message from another server names its server after the
 * sender, the chat header says how many servers share the channel, and the sidebar row has a globe.
 * Each server shows its mark: the plush of its link key, the same on every server.
 */

import { Badge, Globe2, Users } from "@pokebots/ui";
import { For, Show } from "solid-js";
import { useText } from "../../text";
import { ServerMark } from "../servers/ServerRail";

export interface BridgedServer {
  /** The key of the server's link to the room. It seeds the mark. */
  key: string;
  name: string;
}

/** One server's mark, small (the size of a sidebar mark) or medium (a list row). */
export function BridgedServerMark(props: { server: BridgedServer; size?: "sm" | "md" | undefined }) {
  return (
    <span
      class={props.size === "md" ? "bridged-server-mark bridged-server-mark-md" : "bridged-server-mark"}
      aria-hidden="true"
    >
      <ServerMark server={{ id: `bridged-${props.server.key}`, logoUrl: null, name: props.server.name }} />
    </span>
  );
}

/** Overlapping server marks. */
export function BridgedServerStack(props: {
  servers: readonly BridgedServer[];
  size?: "sm" | "md" | undefined;
  title?: string | undefined;
}) {
  return (
    <span class="bridged-server-stack" aria-hidden="true" title={props.title}>
      <For each={props.servers.slice(0, 4)}>{(server) => <BridgedServerMark server={server} size={props.size} />}</For>
    </span>
  );
}

/** The server of a message from another server, after the sender's name. */
export function BridgedOrigin(props: { server: string; serverKey: string }) {
  const { t } = useText();
  return (
    <span class="bridged-origin-label" title={t("channel.bridge.from", { server: props.server })}>
      <BridgedServerMark server={{ key: props.serverKey, name: props.server }} />
      <span>{props.server}</span>
    </span>
  );
}

/** The chat header badge: the channel is shared, and with how many other servers. */
export function ChannelSharedBadge(props: { servers: readonly BridgedServer[]; roomName: string; paused: boolean }) {
  const { t } = useText();
  const label = () =>
    props.servers.length
      ? t("channel.bridge.sharedWith", { count: props.servers.length })
      : t("channel.bridge.sharedWaiting");
  return (
    <Badge
      variant={props.paused ? "outline" : "secondary"}
      class="bridged-shared-badge"
      title={props.paused ? t("channel.bridge.pausedShort") : t("channel.bridge.linkedTo", { room: props.roomName })}
    >
      <Show when={props.servers.length} fallback={<Globe2 class="bridged-shared-globe" aria-hidden="true" />}>
        {/* A narrow header shows only the marks, so their tooltip says how many servers share it. */}
        <BridgedServerStack servers={props.servers} title={label()} />
      </Show>
      <span class="bridged-shared-long">{label()}</span>
    </Badge>
  );
}

/**
 * The sidebar mark after the name: a small globe for a linked channel. A shared room shows people only
 * beside a picture of its own, because its neutral avatar says it already; a screen reader hears both.
 */
export function ChannelSharedMark(props: { room?: boolean | undefined; picture?: boolean | undefined }) {
  const { t } = useText();
  const label = () => t(props.room ? "sharedRooms.shared" : "channel.bridge.sharedMark");
  return (
    <Show when={!props.room || props.picture} fallback={<span class="sr-only">{label()}</span>}>
      <span class="bridged-sidebar-mark" title={label()}>
        <Show when={props.room} fallback={<Globe2 aria-hidden="true" />}>
          <Users aria-hidden="true" />
        </Show>
        <span class="sr-only">{label()}</span>
      </span>
    </Show>
  );
}
