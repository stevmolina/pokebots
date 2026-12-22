import type { DeviceSessionEvent } from "@pokebots/contracts/device-session-events";
import { Skeleton } from "@pokebots/ui";
import { lazy, Loading, Show } from "solid-js";
import type { ShiplyOpen } from "./ShiplySessionCard";
import type { ShiplyTarget } from "./shiply-target";

const ShiplySessionCard = lazy(() => import("./ShiplySessionCard"));
const ShiplyRequestCard = lazy(() => import("./ShiplyRequestCard"));

/** The card of a `device-session:*` message. */
export function ShiplyChatCard(props: {
  event: DeviceSessionEvent;
  target: ShiplyTarget;
  onOpen: ShiplyOpen | undefined;
}) {
  const session = () => (props.event.kind === "session" ? props.event : undefined);
  const request = () => (props.event.kind === "request" ? props.event : undefined);
  return (
    <Loading fallback={<Skeleton class="shiply-screen-skeleton" />}>
      <Show when={session()}>
        {(event) => <ShiplySessionCard target={props.target} session={event()} onOpen={props.onOpen} />}
      </Show>
      <Show when={request()}>
        {(event) => <ShiplyRequestCard target={props.target} requestId={event().requestId} onOpen={props.onOpen} />}
      </Show>
    </Loading>
  );
}
