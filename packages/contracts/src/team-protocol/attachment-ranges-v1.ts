// Frozen optional attachment-ranges-v1 wire contract.
//
// What it grants, recorded here because freezing it makes it permanent: `GET
// /v1/attachments/<id>/bytes?start=<n>&length=<n>` answers one part of an attachment, so a player can
// start before it has the whole file and can go to another position. The member reads it with the same
// access as the file itself (`GET /v1/attachments/<id>`). `start` is a byte offset and `length` is from 1
// to `ATTACHMENT_RANGE_BYTES`. The answer is a file with the `Content-Type` of the attachment. It holds
// `length` bytes, or fewer at the end of the attachment. Its name is `<size>.part`, where `<size>` is the
// size of the whole attachment in bytes: a WebRTC answer keeps the name and the type of a file, and no
// other header. A `start` at or after the end gets 416, other values get 400, and a missing file gets 404.
// An attachment id names bytes that do not change, so a client can keep the parts as long as it keeps the
// file. A client asks for it only from a host that sends this capability; without it, the client reads the
// whole file, as before. Over WebRTC the route is a side route (`side-routes.ts`): its request frame has
// no body, and an error answer is the error envelope. Widening any of it needs a second capability string.
import { type AdminDecoder, adminRoute, type OptionalRouteCodec } from "./admin-wire";

export const ATTACHMENT_RANGES_CAPABILITY = "attachment-ranges-v1";

/** The most bytes of one answer. */
export const ATTACHMENT_RANGE_BYTES = 1024 * 1024;

/** The route of a part of an attachment, for each method. Only `GET` is served. */
export function isAttachmentRangeRoute(path: string): boolean {
  return /^\/v1\/attachments\/[^/]+\/bytes$/u.test(new URL(path, "http://openbot.invalid").pathname);
}

/** The part that a request names, or null when the values are not valid. */
export function decodeAttachmentRange(query: URLSearchParams): { start: number; length: number } | null {
  const [start, length] = [wholeNumber(query.get("start")), wholeNumber(query.get("length"))];
  if (start === null || length === null || length < 1 || length > ATTACHMENT_RANGE_BYTES) return null;
  return { start, length };
}

/** The name of an answer, which gives the size of the whole attachment. */
export function attachmentRangeName(size: number): string {
  return `${size}.part`;
}

/** The size of the whole attachment. Throws for another name. */
export function decodeAttachmentRangeName(name: string): number {
  const size = name.endsWith(".part") ? wholeNumber(name.slice(0, -".part".length)) : null;
  if (size === null) throw new Error("Invalid attachment part.");
  return size;
}

function wholeNumber(text: string | null): number | null {
  if (text === null || !/^\d{1,15}$/u.test(text)) return null;
  return Number(text);
}

/** The desktop sends no body and the web client sends `{}`. Anything else is not accepted. */
const noBody: AdminDecoder = (value) => {
  if (value === undefined || value === null) return null;
  if (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0) return null;
  throw new Error("Invalid attachment part request.");
};

/** A part is sent as a file, never as JSON. */
const fileOnly: AdminDecoder = () => {
  throw new Error("Invalid attachment part response.");
};

export const ATTACHMENT_RANGES_CODEC: OptionalRouteCodec = adminRoute(noBody, fileOnly);
