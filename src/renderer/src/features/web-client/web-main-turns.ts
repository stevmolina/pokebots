/**
 * The running turn of each agent's own chat, by agent id. The host names them in its runtime snapshot for
 * all agents. The loaded pages are only a fallback before the first snapshot: a chat that was never opened has
 * no page, and the page of a chat that the member left is not read again, so a click would change the state.
 */
export function webMainTurns(
  reported: Readonly<Record<string, string>> | null,
  conversations: Readonly<Record<string, { page?: { activeTurnId: string | null } | null | undefined }>>,
): Record<string, string | null> {
  if (reported) return { ...reported };
  return Object.fromEntries(
    Object.entries(conversations).map(([id, conversation]) => [id, conversation.page?.activeTurnId ?? null]),
  );
}
