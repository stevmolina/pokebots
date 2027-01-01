# A direct connection when a phone returns

This experiment covers a phone that already proved its identity. It makes no new account session. First use, a lost session, a revoked device, a different account and a host restart all need the existing authenticated route.

## Choice

The operator saves one exact secure WebSocket origin for a particular host in the experimental phone configuration. Both the phone and host must opt in. Keep it off by default. A route learned from untrusted server data, a chat, a deep link or a redirect must never set this address. Do not send an account token, a local API token or a Signal ticket on this connection. The host listens only on a separate loopback port behind a TLS endpoint controlled by the operator. Do not expose the Team API or change the settings of a live proxy. Refuse private-network-only hosts on this public route.

## Trust and access

Use a short in-memory lease bound to the existing signed-in phone key, host key, logical session and authenticated member. The authenticated WebRTC handshake is the only way to establish this binding. Use the existing Ed25519 implementation. Require proof of possession in both directions with fresh nonces, typed transcripts scoped to this route and a one-use challenge. Verify the pinned host before sending application data. A route address alone never proves identity. A public key or an id alone never grants access.

Use the existing host session and authorizer. Invalidate the binding on sign-out, session revocation, peer disposal, account or host change, policy change and expiry. Reject pending completions for an old binding. Bound the lease even if the revocation feed is lost. No central request is needed to resume within the lease. A lease cannot renew itself. Do not introduce a second authority for membership. Reject bad frames, limit frame size and pending sockets, and send no raw exception, user data or secrets to logs.

## Connection race

Keep a working route while preparing a replacement. Race an authenticated direct connection to the saved endpoint against the usual return through the existing peer. Apply a short deadline only to the new route. Keep the existing route available when direct access fails or is off. Choose by authenticated readiness, never by TCP open. The losing attempt cannot invalidate the shared session. Never replay a mutation or copy a chat off the host into a new service. Use the normal Team API authorization and event stream. No change to a released protocol.

Prefer the existing phone key owner in the hidden page for the first implementation. A native WebSocket avoids the page bridge but moving the identity or duplicating private keys to do it needs its own review. Benchmarks must include connection and first read, with the same network delay on both routes. A simulated delay is not an iPhone measurement or a T3 comparison.

## Switches

Both switches stay off unless the operator turns them on.

The host listens only when `POKEBOTS_DIRECT_PHONE_RESUME` is `1` and `POKEBOTS_DIRECT_PHONE_LISTEN` is `127.0.0.1:<port>` or `[::1]:<port>`. Any other address, including a public address or `0.0.0.0`, leaves the listener off. The operator puts TLS in front of that loopback port. This program does not change a proxy.

The phone uses an address only after `saveDirectPhoneOrigin(hostId, origin)` and `setDirectPhoneEnabled(true)`. The origin must be an exact `wss://` URL with no user name, query, or hash. An explicit default port is rejected. Server data cannot set the address. The native side and the hidden page do not share memory, so the native side passes the saved origin through the page handle and the page checks it again. A restart clears the saved address.
