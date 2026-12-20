import { attachmentMimeTypeForName } from "@pokebots/contracts/attachment-files";
import type { AttachmentSummary } from "@pokebots/contracts/ipc";

const LOCAL_ATTACHMENT_SCHEME = "openbot-attachment:";
const REMOTE_ATTACHMENT_SCHEME = "openbot-remote-attachment:";

/**
 * Mime types that keep their original URL in chat thumbnails:
 * - GIFs animate only in their original file.
 * - SVGs are vector text and already small.
 */
const FULL_ONLY_IMAGE_TYPES = new Set(["image/gif", "image/svg+xml"]);

/**
 * Returns the small preview URL (`?preview=1`, `attachment-preview-v1`) for a local or remote
 * raster image attachment, or the original `previewUrl` for non-images, GIFs, SVGs, and web URLs.
 */
export function attachmentThumbnailUrl(
  attachment: Pick<AttachmentSummary, "name" | "mimeType" | "previewUrl"> | undefined,
): string | null | undefined {
  const url = attachment?.previewUrl;
  if (!attachment || (!url?.startsWith(REMOTE_ATTACHMENT_SCHEME) && !url?.startsWith(LOCAL_ATTACHMENT_SCHEME)))
    return url;
  const mimeType = (
    attachment.mimeType.split(";", 1)[0]?.trim().toLowerCase() || attachmentMimeTypeForName(attachment.name)
  ).toLowerCase();
  if (!mimeType.startsWith("image/") || FULL_ONLY_IMAGE_TYPES.has(mimeType)) return url;
  try {
    const parsed = new URL(url);
    if (parsed.searchParams.get("preview") === "1") return url;
    parsed.searchParams.set("preview", "1");
    return parsed.toString();
  } catch {
    return url;
  }
}
