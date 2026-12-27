// Frozen optional agent-thread-home-v1 wire contract (Pokebots).
//
// What it grants, recorded here because freezing it makes it permanent: with this capability,
// `POST /v1/agent-thread-purpose/list` also answers the internal threads that `agent-thread-purpose-v1`
// leaves out: the chat that asked is gone, was never a chat of an agent, or belongs to an agent that the
// member cannot send a message to. `parent` of such an entry is the own chat of the agent that does the
// work, where the client shows it as any other internal work. The entry does not say that another chat
// asked. An own chat with no conversation yet has the agent id as `parentThreadId`. It has no route of its
// own and needs `agent-thread-purpose-v1`. A peer without it gets the answer of that contract unchanged.
export const AGENT_THREAD_HOME_CAPABILITY = "agent-thread-home-v1";
