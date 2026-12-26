import { defineMessages } from "../../../message";

export const messages = defineMessages("error.shiply", {
  // Shiply device link, approval and agent tool errors.
  "error.shiply.agentExternalChat": "A chat from another app cannot use devices.",
  "error.shiply.agentNotLinked": "The person who asked has no linked Shiply account. They can link one under Devices.",
  "error.shiply.agentSeveralPeople":
    "Several people asked in this turn, so the agent cannot use a Shiply account. One person must send the request.",
  "error.shiply.badAnswer": "Shiply sent an answer that this app cannot read.",
  "error.shiply.codeExpired": "The link code ended. Start the link again.",
  "error.shiply.costChanged": "The cost of the device changed. Read it again before you approve.",
  "error.shiply.failed": "The Shiply operation failed.",
  "error.shiply.includedAccountAge": "Included devices are available 24 hours after you create your Pokebots account.",
  "error.shiply.includedBusy": "The included devices are busy. Stop your active device or try again later.",
  "error.shiply.includedDisabled": "Included devices are off on this server. You can connect your own Shiply account.",
  "error.shiply.includedDuration": "An included session can run for up to 5 minutes. Request a shorter session.",
  "error.shiply.includedQuota":
    "You reached your included device limit. Wait for it to reset or connect your own Shiply account.",
  "error.shiply.includedRate": "Too many included device requests. Wait a few minutes and try again.",
  "error.shiply.includedUnavailable":
    "No included device can do this now. Try a browser task or connect your own Shiply account.",
  "error.shiply.includedUnsupported":
    "This task needs a different device. Choose a compatible device or link your own.",
  "error.shiply.linkDenied": "The link was refused on the Shiply page.",
  "error.shiply.linkExpired": "The Shiply link ended. Link your account again.",
  "error.shiply.linkFailed": "The Shiply link could not be saved on this computer.",
  "error.shiply.linkRevoked": "This link was removed in Shiply. Link your account again.",
  "error.shiply.notLinked": "No Shiply account is linked.",
  "error.shiply.offerOff": "This computer does not offer its devices. Turn that on under Devices.",
  "error.shiply.offerUnsupported": "This computer has no simulators to offer.",
  "error.shiply.offline": "Shiply cannot be reached. Try again later.",
  "error.shiply.ownerOnly": "Only the owner of this computer can offer its devices.",
  "error.shiply.refused": "Shiply refused the request ({code}).",
  "error.shiply.replayNotReady": "The replay is not ready.",
  "error.shiply.requestEnded": "This approval request ended. Start the device again.",
  "error.shiply.requestNotFound": "This approval request was not found.",
  "error.shiply.unavailable": "Shiply is not available on this server.",
});
