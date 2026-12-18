// Frozen optional independent-threads-v1 wire contract.
//
// What it grants, recorded here because freezing it makes it permanent: a signed-in member can
// discover the paired independent servers of an agent's home, so the Run on UI can link to the
// direct owner browser client of each one. An independent server runs its own threads on its own
// host: it is not a runner of `session-runner-v1`, it never appears in the runner picker, and it
// never moves a session through `agent-thread-placement-v1`. The home only names it; the person
// opens it in a browser.
//
// Discovery rides on `machinesV2` of `session-runner-v2`: when the request advertises this
// capability, the answer may also name `independentServers`, each with an `id` and a `url`. The
// URL is a safe origin only: `https://` with no credentials, path, query or fragment, or
// `http://127.0.0.1[:port]` for local tests. Anything else is dropped. A host without this
// capability answers `machinesV2` as before, with no new field. Widening any of it needs a second
// capability string.
export const INDEPENDENT_THREADS_CAPABILITY = "independent-threads-v1";
