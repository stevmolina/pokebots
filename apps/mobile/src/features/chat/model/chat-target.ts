import type { ChannelIcon } from "@pokebots/contracts/ipc";
import type { MobileAgent } from "@/features/workspace/model/workspace-types";

export type ChatTarget =
  | (Pick<MobileAgent, "id" | "serverId" | "name" | "avatarSeed" | "avatarHue" | "avatarColor"> & { kind: "agent" })
  | {
      kind: "channel";
      id: string;
      serverId: string;
      name: string;
      members: MobileAgent[];
      /** The channel picture, which takes the place of the member faces. */
      icon?: ChannelIcon | null;
      imageUrl?: string | null;
      /** The other servers of a channel linked to a room on Rooms. Absent for a channel that is not shared. */
      bridge?: { servers: readonly { key: string; name: string }[] } | null;
    };

/** The target of a chat with one agent, such as an agent task. */
export type AgentChatTarget = Extract<ChatTarget, { kind: "agent" }>;
