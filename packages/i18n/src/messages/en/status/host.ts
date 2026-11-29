import { defineMessages } from "../../../message";

export const messages = defineMessages("status.host", {
  // Status lines of the WebRTC host.
  "status.host.registered": "Registered this Pokebots for WebRTC access.",
  "status.host.keyRotated": "Server key changed. Paired devices stay paired.",
  "status.host.identityUpdated": "Server identity updated.",
  "status.host.starting": "Starting the WebRTC host…",
  "status.host.ready": "This Pokebots is ready for WebRTC connections.",
  "status.host.signalLost": "Other devices cannot reach this Pokebots now. It connects again.",
  "status.host.stopping": "Making this Pokebots private…",
  "status.host.private": "This Pokebots is private.",
  "status.host.removed": "This Pokebots was removed from your account. Publish it again to share it.",
  "status.host.bridgeRoomNotice": "A channel that Pokebots servers share. Each message names its server.",
  "status.host.bridgeJoinedNote": "{person} added #{channel} on {server}.",
  "status.host.bridgeLeftNote": "{server} left this room.",
  "status.host.bridgeLinkedNote":
    "{person} linked this channel to the room {room}. Messages here now go to every server in the room.",
  "status.host.bridgeUnlinkedNote": "{person} unlinked this channel from the room {room}.",
});
