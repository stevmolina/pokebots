import type { ShiplySessionRef } from "@pokebots/contracts/team-protocol/shiply-v1";
import { Skeleton } from "@pokebots/ui";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, Show } from "solid-js";
import type { ShiplyCalls } from "./shiply-port";

/**
 * The newest picture of a session. It reads a frame `interval` milliseconds after the last answer
 * while `active` is true, and keeps the last picture when it stops.
 */
export function ShiplyScreen(props: {
  calls: ShiplyCalls;
  session: ShiplySessionRef;
  interval: number;
  active: boolean;
  alt: string;
  class?: string;
  imageRef?: ((element: HTMLImageElement) => void) | undefined;
  children?: JSX.Element;
}) {
  const [source, setSource] = createSignal<string | undefined>(undefined);
  let etag: string | undefined;
  createEffect(
    () => ({
      active: props.active,
      interval: props.interval,
      task: props.session.task,
      lease: props.session.lease,
      calls: props.calls,
    }),
    ({ active, interval, task, lease, calls }) => {
      if (!active) return;
      let stopped = false;
      let timer = 0;
      const read = async () => {
        try {
          const result = await calls.frame({ task, lease, ...(etag ? { etag } : {}) });
          if (stopped) return;
          if (result.frame) {
            etag = result.frame.etag;
            // The page policy takes a data URL for an image, but not a blob URL.
            setSource(`data:${result.frame.mime};base64,${result.frame.data}`);
          }
        } catch {
          // The session card reports a lost connection. The last picture stays.
        }
        if (!stopped) timer = window.setTimeout(() => void read(), interval);
      };
      void read();
      return () => {
        stopped = true;
        window.clearTimeout(timer);
      };
    },
  );
  return (
    <Show when={source()} fallback={<Skeleton class="shiply-screen-skeleton" />}>
      {(url) => (
        <img
          ref={(element) => props.imageRef?.(element)}
          class={props.class ?? "shiply-screen-image"}
          src={url()}
          alt={props.alt}
          draggable={false}
        />
      )}
    </Show>
  );
}
