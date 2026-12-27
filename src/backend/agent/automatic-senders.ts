/**
 * The senders of messages that the host writes itself through `AgentService.sendMessage`. Such a message is in
 * the mailbox as a message of a user, but no person wrote it, so it is no action of a person on a chat.
 */
export const VERIFIED_WORK_SENDER = { id: "verified-work", name: "Verification" } as const;
export const ROOMS_SENDER = { id: "rooms", name: "Rooms" } as const;
/** Wakes a chat for open coding work. Its name is in the language of the host. */
export const CODING_SENDER_ID = "coding-completion";

const AUTOMATIC_SENDER_IDS: ReadonlySet<string> = new Set([VERIFIED_WORK_SENDER.id, ROOMS_SENDER.id, CODING_SENDER_ID]);

/** No sender is the person at this computer. */
export function isAutomaticSender(sender: { id: string } | undefined): boolean {
  return sender !== undefined && AUTOMATIC_SENDER_IDS.has(sender.id);
}
