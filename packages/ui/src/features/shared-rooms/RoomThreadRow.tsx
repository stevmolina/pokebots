import { Button } from "@pokebots/ui";
import { AgentAvatar } from "@pokebots/ui/features/agents/AgentAvatar";
import type { ChatMessageAuthor } from "@pokebots/ui/features/conversation/ChatMessageRow";
import { UserAvatar } from "@pokebots/ui/user-avatar";
import { For, Show } from "solid-js";

/** The line of a thread under its first message: who replied, how many replies, and when the last one came. */
export function RoomThreadRow(props: {
  faces: readonly ChatMessageAuthor[];
  label: string;
  time: string;
  lastAt: string;
  /** The thread shows beside the chat now. */
  open: boolean;
  /** The first message is the reader's own, which stands on the right. */
  own: boolean;
  onOpen: () => void;
}) {
  return (
    <div class={["room-thread-line", { "room-thread-line-own": props.own }]}>
      <Button
        variant="ghost"
        size="sm"
        type="button"
        class="room-thread-row"
        aria-expanded={props.open ? "true" : "false"}
        onClick={() => props.onOpen()}
      >
        <span class="room-thread-faces" aria-hidden="true">
          <For each={props.faces}>
            {(face) => (
              <Show
                when={face.kind === "agent"}
                fallback={
                  <UserAvatar
                    class="shared-avatar"
                    user={{ name: face.name, email: "", avatarUrl: face.avatarUrl ?? null }}
                    decorative
                  />
                }
              >
                <AgentAvatar
                  agent={face.agent}
                  url={face.avatarUrl}
                  seed={face.agent?.avatarSeed ?? face.avatarSeed}
                  hue={(face.agent ? face.agent.avatarHue : face.avatarHue) ?? null}
                  color={(face.agent ? face.agent.avatarColor : face.avatarColor) ?? null}
                />
              </Show>
            )}
          </For>
        </span>
        <span class="room-thread-count">{props.label}</span>
        <time class="room-thread-time" datetime={props.lastAt}>
          {props.time}
        </time>
      </Button>
    </div>
  );
}
