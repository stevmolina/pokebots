// Optional WebRTC extension of `conversation-page-reuse-v1`: a changed page as its changes only.
//
// A client that holds a tagged page sends `pageDelta: true` beside its `pageTag`. The host still reads,
// authorizes and projects the page for this member. When it remembers that it sent the tagged page on
// this connection, it can answer with a 200 result that has:
// - `basePage`: the `pageTag` of the request. The client applies the changes to that page only.
// - `pageTag`: the tag of the new page.
// - `body`: the new page, with these two differences:
//   - `messages` holds each new or changed message, and `[start, count]` for messages that are the same
//     as in the base page. A message of the base page that no entry names is no longer in the page.
//   - `references` holds the new or changed references only, and `keptReferences` the IDs of the same ones.
// `body` can be compressed (`compact-rpc-v1`). A host that does not remember the tag, for example after a
// new connection, sends the full page. So a client can ask at any time, and a lost page costs one full read.
export const CONVERSATION_PAGE_DELTA_CAPABILITY = "conversation-page-delta-v1";
