import type { AvatarColor } from "@pokebots/contracts/ipc";
import type { AgentProfile } from "../../data";
import type { ChatMessageAuthor } from "./ChatMessageRow";

/**
 * The values of the old "Your bubbles" setting. Every person now has the same neutral bubble, so
 * Settings no longer shows the setting, and a saved value has no effect. The saved value stays.
 */
export type ChatBubbleStyle = "solid" | "tint" | "classic";

/**
 * The reader's own author in a chat. The style and the agent do not change the bubble any more: the
 * bubble is the same neutral gray for every person.
 */
export function ownMessageAuthor(input: {
  name: string;
  style: ChatBubbleStyle;
  agent: AgentProfile | undefined;
  chatColor: AvatarColor | undefined;
}): ChatMessageAuthor {
  return { kind: "you", name: input.name, chatColor: input.chatColor };
}
