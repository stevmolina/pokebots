### Fixed

- When an agent gives work to another agent and that work continues later, for example after a script event or a
  background job, the chat that asked now gets the final result. Before, it got only the first message, such as
  "Waiting for capacity", and then nothing.
- A result that Pokebots did not deliver because it stopped or restarted at that moment now arrives after the start,
  once. This applies to work of the last 24 hours.
- A chat whose turn a restart cut still continues when the work that it gave to another agent is done. A chat that
  you stopped stays stopped.
- Your late answer to a question from delegated work no longer moves that work into your chat list.
