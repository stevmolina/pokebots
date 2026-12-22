import { readFile, realpath } from "node:fs/promises";
import { dirname } from "node:path";
import { attachmentMimeTypeForName } from "@pokebots/contracts/attachment-files";
import { isChatVisualMimeType } from "@pokebots/contracts/chat-visual";
import { ATTACHMENT_LIMITS } from "@pokebots/contracts/input-limits";
import { type FilePreview, filePreviewKindForFile } from "@pokebots/contracts/ipc";
import { sourceText } from "@pokebots/i18n/source";
import { Effect } from "effect";
import { attachmentCall } from "../backend/attachment-effects";
import { type FilePreviewOwner, filePreviewPages } from "./file-preview-pages";

export function mimeTypeForName(name: string) {
  return attachmentMimeTypeForName(name);
}

export function filePreviewFromBytes(name: string, bytes: Uint8Array): FilePreview {
  if (bytes.byteLength > ATTACHMENT_LIMITS.fileBytes) throw new Error(sourceText("error.attachment.previewTooLarge"));
  const mimeType = mimeTypeForName(name);
  const kind = filePreviewKindForFile(name, mimeType);
  return { name, size: bytes.byteLength, mimeType, previewKind: kind, bytes: kind === "none" ? null : bytes };
}

export const localFilePreview = Effect.fn("FilePreview.local")(function* (
  path: string,
  name: string,
  size: number,
  owner: FilePreviewOwner,
  maxBytes: number = ATTACHMENT_LIMITS.fileBytes,
) {
  const mimeType = mimeTypeForName(name);
  // A file over the limit is not read. The panel still opens, reveals and saves it by its path.
  const kind = size > Math.min(maxBytes, ATTACHMENT_LIMITS.fileBytes) ? "none" : filePreviewKindForFile(name, mimeType);
  const bytes = kind === "none" ? null : new Uint8Array(yield* attachmentCall(() => readFile(path)));
  // A page can load the images next to its file, so it gets the real folder of the file. Without
  // the folder, the page still shows, as before.
  const folder =
    bytes && isChatVisualMimeType(mimeType)
      ? yield* attachmentCall(() => realpath(dirname(path))).pipe(Effect.orElseSucceed(() => undefined))
      : undefined;
  const pageUrl = bytes ? filePreviewPages.add(mimeType, bytes, filePreviewPages.generation, folder, owner) : undefined;
  return {
    name,
    size,
    mimeType,
    previewKind: kind,
    bytes,
    ...(pageUrl ? { pageUrl } : {}),
  };
});
