import { toast } from "@pokebots/ui";
import { currentText } from "@pokebots/ui/text";
import type { ThreadSendGuard } from "../conversation/conversation-types";

/** Ends the question on screen with "do not send". The toast of a new question replaces it, and tells it nothing. */
let endOpenQuestion: (() => void) | null = null;

/**
 * The explicit fallback when a message goes to a session whose machine cannot run it now. Reads
 * the machines again first, so the question reflects the state at send time. Never moves by
 * itself: "Send on home" moves home, and Cancel or a dismiss sends nothing. The draft stays in
 * the box either way, because the caller asks before it clears anything.
 *
 * Gives true when the send may go: the session runs on the home, on an online machine, or on the
 * home after the person's explicit choice.
 */
export async function confirmPlacementSendTarget(guard: ThreadSendGuard): Promise<boolean> {
  const checked = await guard.check();
  if (checked.ok) return true;
  const { t } = currentText();
  const title = t(
    checked.reason === "offline" ? "composer.runOn.offlineSendTitle" : "composer.runOn.removedSendTitle",
    {
      machine: checked.machine,
    },
  );
  return new Promise<boolean>((resolve) => {
    let settled = false;
    let actionPending = false;
    const settle = (value: boolean) => {
      if (settled) return;
      settled = true;
      if (endOpenQuestion === end) endOpenQuestion = null;
      resolve(value);
    };
    // A move home that already runs gives its own answer.
    const end = () => {
      if (!actionPending) settle(false);
    };
    endOpenQuestion?.();
    endOpenQuestion = end;
    toast.warning(title, {
      // One question at a time: a second send replaces the first, and no toast piles up.
      id: "run-on-send-fallback",
      description: t("composer.runOn.sendOnHomeBody"),
      action: {
        label: t("composer.runOn.sendOnHome"),
        onClick: () => {
          // A double click sends one move: later clicks do nothing while the first settles.
          if (settled || actionPending) return;
          actionPending = true;
          void guard.moveHome().then(settle, () => settle(false));
        },
      },
      cancel: { label: t("common.cancel"), onClick: () => settle(false) },
      // Never move by itself, and never let an automatic dismissal win over the person's
      // explicit "Send on home" once clicked: only an explicit Cancel settles otherwise.
      onDismiss: () => {
        if (actionPending) return;
        settle(false);
      },
      onAutoClose: () => {
        if (actionPending) return;
        settle(false);
      },
    });
  });
}
