import { Dialog } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import ShiplyPicker, { type ShiplyPickerProps } from "./ShiplyPicker";

/** A compact dialog on a computer and a bottom sheet on a narrow screen. Escape closes it. */
export default function ShiplyPickerDialog(props: ShiplyPickerProps) {
  const { t } = useText();
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay>
          <Dialog.Content as="section" class="shiply-dialog" aria-label={t("shiply.picker.title")}>
            <ShiplyPicker {...props} />
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
