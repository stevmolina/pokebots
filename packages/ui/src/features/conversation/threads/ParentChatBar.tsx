import { Button } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { BranchIcon } from "../ConversationIcons";

/** The chat that started the open thread as a worker. */
export interface ParentChat {
  /** The title of the parent thread, or the name of the agent for its own chat. */
  title: string;
  onOpen: () => void;
}

/** The bar at the top of a worker's chat: where it came from, and the way back. */
export function ParentChatBar(props: { parent: ParentChat }) {
  const { t } = useText();
  return (
    <div class="parent-chat-bar">
      <BranchIcon />
      <span class="parent-chat-bar-title" title={props.parent.title}>
        {t("conversation.lineage.from", { title: props.parent.title })}
      </span>
      <Button variant="ghost" size="xs" type="button" onClick={() => props.parent.onOpen()}>
        {t("conversation.lineage.openParent")}
      </Button>
    </div>
  );
}
