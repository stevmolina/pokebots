import type { SharedRoomsResult } from "@pokebots/contracts/shared-rooms";
import { decodeSharedRoomsResult } from "@pokebots/contracts/shared-rooms-decoding";

/** The answer of `sharedRooms.execute` from main. */
export function decodeSharedRoomsResultFromMain(value: unknown): SharedRoomsResult {
  return decodeSharedRoomsResult(value);
}
