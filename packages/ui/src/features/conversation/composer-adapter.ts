import type { JSX } from "@solidjs/web";
import type { ComposerAddMenuProps } from "./ComposerAddMenu";
import type { ComposerUploadFile } from "./ComposerAttachmentRow";
import type { ComposerEditorProps } from "./ComposerEditor";
import type { ComposerSendVoice } from "./ComposerSendControl";

/**
 * The editor behaviors that every message box has: the agent's own chat and each side thread. A
 * consumer builds one value and gives it to the editor, so that a new behavior reaches every box.
 */
export type ComposerEditorAdapter = Pick<
  ComposerEditorProps,
  "onSteer" | "onSearchThreads" | "onCopyAttachments" | "onPasteAttachments"
>;

/** The "+" menu items that every message box has, beyond files, skills and the side question. */
export type ComposerMenuAdapter = Pick<
  ComposerAddMenuProps,
  "onChoosePhotos" | "onPointAndChat" | "onTeach" | "onVoice" | "onNewThread"
>;

/** The files of a message box that still upload, with the actions of their chips. */
export interface ComposerUploadsAdapter {
  files: readonly ComposerUploadFile[];
  onRemove?: ((uploadId: string) => void) | undefined;
  onRetry?: ((uploadId: string) => void) | undefined;
  /** Stops the file imports that run. Without it, the box has no Cancel. */
  onCancel?: (() => void) | undefined;
}

/**
 * Everything a message box takes from the chat it belongs to, in one value: the agent's own chat and
 * each side thread give the same shape, so a thread view gets a new composer feature without a new prop.
 */
export interface ComposerSurface {
  editor?: ComposerEditorAdapter | undefined;
  menu?: ComposerMenuAdapter | undefined;
  uploads?: ComposerUploadsAdapter | undefined;
  /** Send with nothing to send: start or end the voice conversation. Without it, Send stays. */
  voice?: { send: ComposerSendVoice | undefined; onToggle: () => void } | undefined;
  /** Rows above the message box, such as the read-aloud bar and the background workers. */
  above?: JSX.Element;
  /** A row under the message box, such as the Run on menu. */
  below?: JSX.Element;
  /** Notices inside the card above the message box. Each one is a `ComposerStackCard`. */
  notices?: JSX.Element;
}
