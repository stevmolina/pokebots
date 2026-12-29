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

Use a private phone build. Set `EXPO_PUBLIC_DIRECT_PHONE_RESUME=1`,
`EXPO_PUBLIC_DIRECT_PHONE_HOST_ID` to the host ID, and
`EXPO_PUBLIC_DIRECT_PHONE_ORIGIN` to a secure origin such as `wss://server.example.test`.
Leave all three unset for shared builds. These values are visible in the bundle. Never include a
secret. Use only a canonical origin with no path, trailing slash, user name, query, fragment or
explicit default port. The native side passes it only to that host's hidden page. The page checks
the origin again. There is no address field in the app and no automatic discovery.

Terminate TLS on the host. A proxy can see the data. Use a dedicated origin, do not redirect
requests, disable payload logs and restrict connection rates and request sizes. Keep the local
API private. Removing the host settings and restarting the test host closes this route. Remove
the phone settings in the next build to stop attempts.

## Scope of the first experiment

- Only a return to a live, authenticated peer within 120 seconds of the handshake can race.
  The lease cannot outlast the session. A return does not extend it. Loss of the WebView, a
  detected network move, an expired lease or a host restart still uses normal recovery.
- The usual reads go out at once. A WebRTC reply can cancel the socket attempt. If the socket
  authenticates first, it carries copies of up to two reads, `GET /v1/compatibility` and
  `GET /v1/agents`. They use the same request IDs and the host's existing in-flight work and
  response cache. The first valid answer settles each read. A direct failure never has to
  reconstruct a write. Messages, events, files and all other operations stay on WebRTC.
- The phone stops waiting for direct authentication after 2.5 seconds. If the old path has
  not answered and the new path authenticates, the phone also starts a normal path repair
  unless it already started one on return. A fast read cannot by itself restore events.
- The server caps active leases at 32, upgraded sockets at eight and pending proofs at four.
  It closes idle unauthenticated sockets after five seconds. The host checks lease identity on
  proof, read and reply. A session revocation or a switch to private networking invalidates
  the lease. A missed central revocation can remain unknown until the lease expires.

## Checks

Run `node --import tsx scripts/direct-phone-resume-e2e.ts` for the TLS listener, both outcomes
of the race, invalid proofs, replay, expiry, limits and revocation. Run
`bun scripts/team-protocol-v10-e2e.ts` for the grant from a signed WebRTC handshake,
an authorized agent read through the real host and the removal of its lease on revocation.
These tests use temporary profiles and local services. They do not measure an iPhone.
