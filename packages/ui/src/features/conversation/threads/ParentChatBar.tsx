import { Button } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { Show } from "solid-js";
import { BranchIcon } from "../ConversationIcons";

/** The chat that started the open thread as a worker. */
export interface ParentChat {
  /** The title of the parent thread, or the name of the agent for its own chat. */
  title: string;
  /** Missing when the parent cannot open. */
  onOpen?: (() => void) | undefined;
}

/** The bar at the top of a worker's chat: where it came from, and the way back. */
export function ParentChatBar(props: { parent: ParentChat }) {
  const { t } = useText();
  // The isolates keep a title of the other text direction in order inside the sentence.
  return (
    <div class="parent-chat-bar">
      <BranchIcon />
      <span class="parent-chat-bar-title" title={props.parent.title}>
        {t("conversation.lineage.from", { title: `\u2068${props.parent.title}\u2069` })}
      </span>
      <Show when={props.parent.onOpen}>
        <Button variant="ghost" size="xs" type="button" onClick={() => props.parent.onOpen?.()}>
          {t("conversation.lineage.openParent")}
        </Button>
      </Show>
    </div>
  );
}
