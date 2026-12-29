# A direct UDP path for a container

A Docker bridge alone does not force a relay. In a test with two independent address translators,
WebRTC could connect directly through a bridge when each translator kept the same UDP source port
for different destinations. When the client gateway changed the port for the server, the same
server needed the relay. Publishing the server's WebRTC ports let that client reach it directly.

## What this explains

STUN tells each peer which address and port the STUN server saw. ICE tests possible paths. TURN
forwards traffic when the two peers cannot reach each other. A relay can also win before a direct
path is ready. Examine the selected pair again after the first read.

On the test date both container networks on the shared machine were IPv4 bridges. None of the 15
containers attached to those networks published a port. The forwarding rules allowed replies to
outbound traffic and dropped unsolicited traffic to the tenant bridge. Four entries with both
candidate types in the current main host log showed a relay on both ends. These are observations,
not a trace of a failed direct check. They cannot establish why each historical connection used
TURN. A phone network can also block UDP. Keep the existing relay service.

## Results on 2026-12-29

Each row has three fresh connections. Times start at the offer and end at the first data channel
reply. They include gathering candidates. This is a local network model with no added latency.
The test exercised the Electron port API, independently of the Pokebots window wiring.

| Client port behavior | Server range | Direct at first reply | Direct two seconds later | Median first reply |
| --- | --- | ---: | ---: | ---: |
| Stable | Unrestricted, no forwarding | 2/3 | 3/3 | 469 ms |
| Different by destination | Unrestricted, no forwarding | 0/3 | 0/3 | 659 ms |
| Different by destination | Restricted, no forwarding | 0/3 | 0/3 | 508 ms |
| Different by destination | Restricted, forwarded | 2/3 | 3/3 | 845 ms |

The mapping made direct access possible. It did not consistently shorten setup. In the last row
one connection used TURN first and changed to a direct path. Check both route and first-read time
on one approved canary before considering any wider change. On a host that admits only TCP, the
UDP path still needs separate firewall approval. Do not remove TURN.

## How to repeat the network test

Use an isolated Linux test machine. Never apply the following topology to an active server.

1. In a disconnected network namespace, put each of two Electron 45.8.2 peers on a different
   private subnet behind its own Linux router. Use virtual Ethernet pairs. Put coturn 4.6.1
   on a third subnet as the only STUN and TURN server. Use test credentials and a separate
   profile for each peer. No real account, signaller, DNS or internet connection is necessary.
2. On each router, masquerade outbound traffic, allow established replies and drop new incoming
   traffic. Do not route the private addresses between peers. Leave the client port unchanged
   for the control. For the other cases, translate the client's outbound UDP to the public
   address of the server into 61000–61999. Keep its original mapping to STUN.
3. Test an unrestricted host, then restrict the host WebRTC window to UDP 20000–20031. Test
   that range both with and without a matching one-to-one destination translation and forwarding
   rule on its router. Start each case with fresh namespaces, sockets and connection tracking.
4. Exchange the complete offer and answer over pipes. Send a data channel message and wait for
   the reply. Read the selected pair from `getStats()` then and two seconds later. Record only
   the candidate types and elapsed time. Count a relay at either end as TURN.
5. Run `xvfb-run -a bun scripts/team-bridge-process-e2e.ts --ports` separately. It checks the
   actual host ports sent to Signal by both the in-process window and the bridge child. See
   `.openbot-build/team-bridge-process-e2e/ports.json` and the [Docker example](../docker.md#direct-team-udp-ports).
   Confirm that the public port learned from external STUN matches the internal port. Publishing
   a different range, or rewriting the port again upstream, can defeat the mapping.

## Daytime restarts

PR #920 changes the default of the app's automatic install switch. It does not change all routes
to an install. The default window starts at 04:00 in the host time zone and lasts two hours. A
scheduled install can run later when work stops. Hosted servers and required updates can start
outside that window. Explicit `now` and `timed` requests bypass automatic spacing. Docker's
instance timer checks every ten minutes with a separate minimum container age of 20 hours by
default. A manual Compose replacement bypasses the app's schedule entirely.

The smallest operational change is to stage routine agent builds and leave installation to the
night job. For a host managed by Compose, coalesce requests to the latest reviewed image in its
existing installer. Check the night window and idle state again immediately before stopping the
container. If either check fails, keep the request for the next window. Keep explicit owner
installs and required updates available. This is a proposal. No timer or installer changes here.

See [server update scheduling](../architecture/servers.md) and [container networking](../docker.md#network).
