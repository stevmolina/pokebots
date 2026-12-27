// Frozen optional attachment-poster-v1 wire contract.
//
// What it grants, recorded here because freezing it makes it permanent: `GET
// /v1/attachments/<id>/poster` answers one small picture of a video attachment, with the size and the
// length of the video, so a chat can show the video before it reads the file. The member reads it with
// the same access as the file itself (`GET /v1/attachments/<id>`). The picture is a JPEG in Base64, its
// longest side is at most `ATTACHMENT_POSTER_EDGE` pixels, and it is typically under 30 KB. `width` and
// `height` are those of the video, upright. `durationMs` is null when the file does not give its length.
// A file that is not a video, or a video that the host cannot decode, gets 415: the client shows its
// usual card and does not ask again. A missing file gets 404. 503 means that the host could not make
// the picture now: the client can ask again later. An attachment id names bytes that do not change, so a
// client can keep the answer as long as it keeps the file. A client asks only a host that sends this
// capability. It never reads the whole file to replace a missing poster. Widening any of it needs a
// second capability string.
import { isDynamicRecord, isNumber, isString } from "../runtime-values";
import { type AdminDecoder, adminRoute, count, fields, nullable, type OptionalRouteCodec, string } from "./admin-wire";

export const ATTACHMENT_POSTER_CAPABILITY = "attachment-poster-v1";

/** The longest side, in pixels, of a poster. */
export const ATTACHMENT_POSTER_EDGE = 480;
/** The longest Base64 text of a poster. The host makes a much smaller one. */
const POSTER_BASE64_LENGTH = 131_072;

export interface AttachmentPoster {
  /** The size of the video, upright. */
  width: number;
  height: number;
  durationMs: number | null;
  /** A JPEG in Base64. */
  data: string;
}

/** The poster route, for each method. Only `GET` is served. */
export function isAttachmentPosterRoute(path: string): boolean {
  return /^\/v1\/attachments\/[^/]+\/poster$/u.test(new URL(path, "http://openbot.invalid").pathname);
}

/** The desktop sends no body and the web client sends `{}`. Anything else is not accepted. */
const noBody: AdminDecoder = (value) => {
  if (value === undefined || value === null) return null;
  if (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0) return null;
  throw new Error("Invalid attachment poster request.");
};

const poster = fields({
  width: count,
  height: count,
  durationMs: nullable(count),
  data: string(POSTER_BASE64_LENGTH),
});

export const ATTACHMENT_POSTER_CODEC: OptionalRouteCodec = adminRoute(noBody, poster);

/** Reads a poster answer. Throws for a picture that is not a JPEG or for a video with no size. */
export function decodeAttachmentPoster(value: unknown): AttachmentPoster {
  const wire = poster(value);
  if (!isDynamicRecord(wire)) throw new Error("Invalid attachment poster.");
  const { width, height, durationMs, data } = wire;
  if (!isNumber(width) || !isNumber(height) || !(durationMs === null || isNumber(durationMs)) || !isString(data))
    throw new Error("Invalid attachment poster.");
  // The Base64 of the three bytes that start each JPEG file.
  if (width < 1 || height < 1 || !data.startsWith("/9j/")) throw new Error("Invalid attachment poster.");
  return { width, height, durationMs, data };
}
