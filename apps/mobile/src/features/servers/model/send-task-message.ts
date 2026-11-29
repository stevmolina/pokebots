/**
 * Restores an archived thread before uploading attachments and sending a message,
 * so sending works against both updated and older hosts and skips uploads if restore fails.
 */
export async function deliverAgentTaskMessage<R>(options: {
  closed: boolean;
  reopen: () => Promise<void>;
  send: () => Promise<R>;
}): Promise<R> {
  if (options.closed) await options.reopen();
  return options.send();
}
