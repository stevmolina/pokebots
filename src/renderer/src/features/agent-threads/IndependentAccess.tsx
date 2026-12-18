import type { IndependentTransport } from "@pokebots/team-client/independent";
import { createSignal, Loading, lazy, onSettled, Show } from "solid-js";

export interface IndependentTarget {
  url?: string;
  agentId?: string;
  taskId?: string | null | undefined;
}

const [target, setTarget] = createSignal<IndependentTarget>();
export function openIndependent(url: string, agentId: string, taskId: string | null | undefined) {
  setTarget({ url, agentId, taskId });
}
export function connectIndependent() {
  setTarget({});
}
const Chat = lazy(() => import("./IndependentChat"));

/** Mounted above workspace connection gates. No server, thread or credential is read from the URL. */
export function IndependentAccess(props: { transport?: IndependentTransport; loadStyles?: () => Promise<unknown> }) {
  onSettled(() => {
    const open = () => {
      void props.loadStyles?.();
      connectIndependent();
    };
    const key = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code === "KeyY" && !target()) {
        event.preventDefault();
        open();
      }
    };
    window.addEventListener("keydown", key);
    if (new URLSearchParams(location.search).has("independent")) open();
    return () => window.removeEventListener("keydown", key);
  });
  return (
    <Loading>
      <Show keyed when={target()}>
        {(initial) => (
          <Chat
            initial={initial}
            {...(props.transport ? { transport: props.transport } : {})}
            close={() => setTarget(undefined)}
          />
        )}
      </Show>
    </Loading>
  );
}
