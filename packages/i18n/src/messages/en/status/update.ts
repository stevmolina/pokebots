import { defineMessages } from "../../../message";

export const messages = defineMessages("status.update", {
  "status.update.waitingForWork": "Waiting for work to finish",
  // Shown on a server while its host copies the data for an update and the server still works.
  "status.update.preparingBackup": "Preparing a backup copy for the update. The server keeps working.",
});
