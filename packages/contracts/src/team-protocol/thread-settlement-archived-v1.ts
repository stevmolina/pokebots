// Frozen optional thread-settlement-archived-v1 capability (Pokebots). It adds no route and no event:
// it changes what the `thread-settlement-v1` states mean on a host that has both.
//
// What it grants, recorded here because freezing it makes it permanent: archived and settled are one
// state. The host does not archive a side thread by itself any more: its automatic archive settles the
// thread for each person instead. The `thread-settlement-v1` read and event show each archived side
// thread as settled (`settledBy: "user"`, `settledAt` at the archive), so a client shows archived and
// settled threads in one Settled list. An unsettle (`settledAt: null`) or a reopen of an archived
// thread restores it. A message to an archived thread restores it. A settled side thread does not
// count toward the open thread limit of the agent. An older client that archives still archives, and
// the host shows the archived thread as settled. Widening any of it needs a second capability string.

export const THREAD_SETTLEMENT_ARCHIVED_CAPABILITY = "thread-settlement-archived-v1";
