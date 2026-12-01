import type { ComposerAddMenuProps } from "./ComposerAddMenu";
import type { ComposerUploadFile } from "./ComposerAttachmentRow";
import type { ComposerEditorProps } from "./ComposerEditor";

/**
 * The editor behaviors that every message box has: the agent's own chat and each side thread. A
 * consumer builds one value and gives it to the editor, so that a new behavior reaches every box.
 */
export type ComposerEditorAdapter = Pick<
  ComposerEditorProps,
  "onSteer" | "onSearchThreads" | "onCopyAttachments" | "onPasteAttachments"
>;

/** The "+" menu items that every message box has, beyond files, skills and the side question. */
export type ComposerMenuAdapter = Pick<ComposerAddMenuProps, "onChoosePhotos" | "onTeach" | "onVoice" | "onNewThread">;

/** The files of a message box that still upload, with the actions of their chips. */
export interface ComposerUploadsAdapter {
  files: readonly ComposerUploadFile[];
  onRemove?: ((uploadId: string) => void) | undefined;
  onRetry?: ((uploadId: string) => void) | undefined;
  /** Stops the file imports that run. Without it, the box has no Cancel. */
  onCancel?: (() => void) | undefined;
}
