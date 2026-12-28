// Optional WebRTC extension for a latest agent page. A client sends pageTag="" to ask for a
// tag, or echoes the tag of a page it still holds on this connection. A host reads the authorized
// page as usual. It can return a full 200 result with pageTag (also with compact-rpc compression).
// Only when every wire field except readState matches, it can instead send a 200 result with
// samePage equal to the nonempty request tag and body containing only the current readState, if any.
// The client replaces the old readState, including when the host omits it, before normal decoding.
// A missing extension always means the ordinary full result.
export const CONVERSATION_PAGE_REUSE_CAPABILITY = "conversation-page-reuse-v1";

export function isPageTag(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/u.test(value);
}

export function isLatestAgentPage(method: string, path: string): boolean {
  return method === "GET" && /^\/v1\/agents\/[^/?]+\/conversation-page(?:\?limit=(?:[2-9]|[1-9]\d|100))?$/u.test(path);
}
