// Frozen optional shared-room-machines-v1 marker. It changes no route and no shape.
//
// What it says about the host, recorded here because freezing it makes it permanent:
//
// - The host keeps the bots that the other machines of the account listed in a room. It does not
//   replace the whole list with its own.
// - `POST /v1/shared-rooms` with `kind: "open"` adds the given bots when the room has a chat already.
//
// A client offers the bot of a second machine only when both machines advertise it. Widening what it
// promises needs a second capability string.

export const SHARED_ROOM_MACHINES_CAPABILITY = "shared-room-machines-v1";
