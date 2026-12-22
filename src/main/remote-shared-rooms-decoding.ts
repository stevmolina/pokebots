import type { SharedRoomsResult } from "@pokebots/contracts/shared-rooms";
import { decodeSharedRoomsResult } from "@pokebots/contracts/shared-rooms-decoding";

/** The answer of a joined server's `shared-rooms-v1` route, after its codec. */
export function decodeSharedRoomsResultFromHost(value: unknown): SharedRoomsResult {
  return decodeSharedRoomsResult(value);
}
