import { type ChannelBridgeResult, decodeChannelBridgeResult } from "@pokebots/contracts/channel-bridge";

/** The answer of `channelBridge.execute` from main: the link view, rooms, invite or new channel. */
export function decodeChannelBridgeResultFromMain(value: unknown): ChannelBridgeResult {
  return decodeChannelBridgeResult(value);
}
