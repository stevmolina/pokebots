import { Button } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { connectIndependent } from "./IndependentAccess";

/**
 * The top-level cold entry: sidebar footer on desktop and web. It opens the
 * manual connect form, so an independent server signs in even with home down.
 */
export function IndependentEntryButton() {
  const { t } = useText();
  return (
    <Button variant="ghost" size="xs" type="button" onClick={() => connectIndependent()}>
      {t("composer.runOn.independentTitle")}
    </Button>
  );
}
