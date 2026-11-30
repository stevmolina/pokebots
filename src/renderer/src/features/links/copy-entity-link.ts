import { createEntityShareUrl, type EntityLinkTarget } from "@pokebots/contracts/entity-links";
import { currentText } from "@pokebots/ui/text";
import { toast } from "@pokebots/ui/toast";

/**
 * Copies a shareable `https://app.pokebots.xyz/app?...` link for a server, bot, session, or channel
 * and shows a confirmation toast.
 */
export function copyEntityLink(target: EntityLinkTarget): void {
  const url = createEntityShareUrl(target);
  void navigator.clipboard
    .writeText(url)
    .then(() => {
      toast.success(currentText().t("settings.mobileConnect.app.linkCopied"));
    })
    .catch(() => undefined);
}
