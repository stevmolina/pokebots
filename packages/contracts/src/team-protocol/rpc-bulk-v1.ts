// Frozen optional rpc-bulk-v1 wire contract. Keep IPC types and limits out of this file.
//
// What it grants: a host that advertises `RPC_BULK_CAPABILITY` accepts an optional secondary ordered
// RTCDataChannel named `RPC_BULK_CHANNEL` alongside the four core Team v2 data channels
// (`rpc`, `events`, `files`, `desktop`). Heavy or slow read/catalog/history RPC requests travel on
// `rpc-bulk` so fast interactive calls on `rpc` never queue behind them in SCTP head-of-line order.
//
// Backwards compatibility (60-day Team API support window):
// - `rpc-bulk` is never required for peer readiness or liveness; closing or omitting it never tears
//   down the peer connection.
// - Authentication frames (`auth-*`) stay strictly on `rpc`. Any authentication frame received on
//   `rpc-bulk` fails the protocol.
// - The host answers every request on the same channel (`rpc` or `rpc-bulk`) on which it arrived.
// - Clients send requests on `rpc-bulk` only after the host advertises `RPC_BULK_CAPABILITY`,
//   `rpc-bulk` is open, and authentication confirmation has finished, falling back to `rpc`
//   otherwise.

export const RPC_BULK_CAPABILITY = "rpc-bulk-v1";
export const RPC_BULK_CHANNEL = "openbot.rpc-bulk.v1";
