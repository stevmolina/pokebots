import type { AttachmentSummary, DraftAttachment, FilePreview } from "@pokebots/contracts/ipc";
import type { ComposerUploadFile } from "@pokebots/ui/features/conversation/ComposerAttachmentRow";
import type { ComposerPasteResult, ComposerSelection } from "@pokebots/ui/features/conversation/ComposerEditor";
import type { ComposerEditorAdapter } from "@pokebots/ui/features/conversation/composer-adapter";
import { copyComposerSelection, type PastedComposerCopy, readComposerCopy } from "./composer-clipboard";
import type { AttachmentUpload } from "./stores/attachment-upload-store";

/**
 * Copy, cut and paste of files in a message box: the agent's own chat and each side thread use it, so
 * the two boxes copy and paste in the same way. `releaseCut` lets the draft go of the files that a cut
 * moved; `paste` imports the files of a copy into the draft.
 */
export function composerClipboardAdapter(deps: {
  preview: ((attachment: AttachmentSummary) => Promise<FilePreview>) | undefined;
  releaseCut: (
    attachments: readonly DraftAttachment[],
    remaining: string,
    copied: Promise<ReadonlySet<string>>,
  ) => void;
  paste: (
    copy: PastedComposerCopy,
    selection: ComposerSelection,
  ) => Promise<ComposerPasteResult | undefined> | undefined;
}): Pick<ComposerEditorAdapter, "onCopyAttachments" | "onPasteAttachments"> {
  return {
    onCopyAttachments: (clipboard, text, attachments, remaining) => {
      const copied = copyComposerSelection(clipboard, text, attachments, deps.preview);
      if (remaining !== undefined) deps.releaseCut(attachments, remaining, copied);
    },
    onPasteAttachments: (clipboard, selection) => {
      const copy = readComposerCopy(clipboard);
      return copy ? deps.paste(copy, selection) : undefined;
    },
  };
}

/** One chip for each file of each import. Only a single-file import knows the bytes of its file. */
export function composerUploadFiles(uploads: readonly AttachmentUpload[]): ComposerUploadFile[] {
  return uploads.flatMap((upload) =>
    upload.files.map((file, index) => ({
      key: `${upload.requestId}:${index}`,
      uploadId: upload.requestId,
      name: file.name,
      size: file.size,
      sent: upload.files.length === 1 ? upload.sent : null,
      error: upload.error,
    })),
  );
}
