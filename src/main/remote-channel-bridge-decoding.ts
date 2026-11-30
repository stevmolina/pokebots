import { type ChannelBridgeResult, decodeChannelBridgeResult } from "@pokebots/contracts/channel-bridge";

/** The answer of a joined server's `channel-bridge-v1` route, after its codec. */
export function decodeChannelBridgeResultFromHost(value: unknown): ChannelBridgeResult {
  return decodeChannelBridgeResult(value);
}
