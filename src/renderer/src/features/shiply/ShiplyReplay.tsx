import { SHIPLY_MAX_REPLAY_BYTES, type ShiplySessionRef } from "@pokebots/contracts/team-protocol/shiply-v1";
import { Button, Play, Spinner } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createSignal, onCleanup, Show } from "solid-js";
import { base64Bytes } from "./shiply-format";
import type { ShiplyCalls } from "./shiply-port";

/** The private recording of an ended session. It is read in chunks and played from memory. */
export default function ShiplyReplay(props: { calls: ShiplyCalls; session: ShiplySessionRef }) {
  const { t } = useText();
  const [url, setUrl] = createSignal<string | undefined>(undefined);
  const [state, setState] = createSignal<"idle" | "loading" | "failed">("idle");
  let owned: string | undefined;
  let disposed = false;
  onCleanup(() => {
    disposed = true;
    if (owned) URL.revokeObjectURL(owned);
  });

  const load = async () => {
    const { calls, session } = props;
    setState("loading");
    try {
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let offset = 0;
      let mime = "video/mp4";
      for (;;) {
        const chunk = await calls.replay({ task: session.task, lease: session.lease, offset });
        if (disposed) return;
        const bytes = base64Bytes(chunk.data);
        mime = chunk.mime;
        chunks.push(bytes);
        offset += bytes.length;
        if (chunk.done) break;
        // A chunk with no bytes would read the same place for ever.
        if (bytes.length === 0 || offset > SHIPLY_MAX_REPLAY_BYTES) throw new Error("Incomplete replay.");
      }
      owned = URL.createObjectURL(new Blob(chunks, { type: mime }));
      setUrl(owned);
      setState("idle");
    } catch {
      if (!disposed) setState("failed");
    }
  };

  return (
    <Show
      when={url()}
      fallback={
        <div class="shiply-message">
          <Show
            when={state() !== "loading"}
            fallback={
              <p class="shiply-message-body" role="status">
                <Spinner /> {t("shiply.replay.loading")}
              </p>
            }
          >
            <Show when={state() === "failed"}>
              <p class="shiply-message-body" role="alert">
                {t("shiply.replay.failed")}
              </p>
            </Show>
            <Button type="button" variant="secondary" size="sm" class="shiply-action" onClick={() => void load()}>
              <Play aria-hidden="true" />
              {t("shiply.action.replay")}
            </Button>
          </Show>
        </div>
      }
    >
      {(source) => (
        /* biome-ignore lint/a11y/useMediaCaption: A screen recording of a device has no speech. */
        <video class="shiply-screen-image" src={source()} controls autoplay playsinline />
      )}
    </Show>
  );
}
