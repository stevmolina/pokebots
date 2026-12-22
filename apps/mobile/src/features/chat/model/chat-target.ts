import type { ChannelIcon } from "@pokebots/contracts/ipc";
import type { SharedRoomView } from "@pokebots/contracts/shared-rooms";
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
      /** A shared room, on a host with `shared-rooms-v1`. */
      room?: SharedRoomView | null;
      /** One thread of the shared room, by the id of its first message. Absent for the main chat. */
      threadRootId?: string;
    };

/** The target of a chat with one agent, such as an agent task. */
export type AgentChatTarget = Extract<ChatTarget, { kind: "agent" }>;
