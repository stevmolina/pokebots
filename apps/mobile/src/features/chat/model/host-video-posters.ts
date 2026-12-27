import type { AttachmentPoster } from "@pokebots/contracts/team-protocol/attachment-poster-v1";
import { errorReference } from "@pokebots/user-errors/reference";

/** A chat can show many video cards at once. */
const CONCURRENT_READS = 2;
/** A poster is typically under 30 KB, so a chat that scrolls back does not ask again. */
const MAX_POSTERS = 24;
/** The host says that there is no poster for this file (404 or 415), so the phone does not ask again. */
const NO_POSTER = /^(?:http|host)\/(?:404|415)(?:\/|$)/u;

/** In memory only. Null is a file that the host has no poster for. */
const posters = new Map<string, AttachmentPoster | null>();
const waiting: (() => void)[] = [];
let reading = 0;
let generation = 0;

const posterKey = (serverId: string, attachmentId: string) => `${serverId}\n${attachmentId}`;

/** The answer the phone has, or undefined before the host gave one. */
export function knownHostPoster(serverId: string, attachmentId: string): AttachmentPoster | null | undefined {
  return posters.get(posterKey(serverId, attachmentId));
}

/**
 * The poster from the host, or null when there is none now. `read` gives null for a host without
 * posters. A card that left the screen while it waited for its turn (`wanted`) sends no request.
 */
export async function loadHostPoster(
  serverId: string,
  attachmentId: string,
  read: () => Promise<AttachmentPoster | null>,
  wanted: () => boolean,
): Promise<AttachmentPoster | null> {
  const key = posterKey(serverId, attachmentId);
  const started = generation;
  // A reader that ends gives its place to the next one, so the count does not change then.
  if (reading < CONCURRENT_READS) reading += 1;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  const keep = (poster: AttachmentPoster | null) => {
    // An answer that arrives after a sign-out or a server removal is not kept.
    if (generation !== started) return;
    posters.set(key, poster);
    for (const oldest of posters.keys()) {
      if (posters.size <= MAX_POSTERS) break;
      posters.delete(oldest);
    }
  };
  try {
    const known = posters.get(key);
    if (known !== undefined) return known;
    if (!wanted()) return null;
    const poster = await read();
    if (poster) keep(poster);
    return poster;
  } catch (error) {
    // Another failure, such as 503, can pass: the next card asks again.
    if (NO_POSTER.test(errorReference(error) ?? "")) keep(null);
    return null;
  } finally {
    const next = waiting.shift();
    if (next) next();
    else reading -= 1;
  }
}

/** Drops the posters of removed servers, or all of them at sign-out. */
export function forgetHostPosters(serverIds?: ReadonlySet<string>): void {
  generation += 1;
  for (const key of posters.keys()) {
    if (!serverIds || serverIds.has(key.slice(0, key.indexOf("\n")))) posters.delete(key);
  }
}
