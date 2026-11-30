import { AppLogo } from "@pokebots/brand";
import type { AppVariant } from "@pokebots/contracts/ipc";
import { Button, X } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";

const PRODUCT_NAME = "Pokebots";

export interface OpenInAppBannerProps {
  /** Custom-scheme `openbot://open?...` URL that hands off directly to the native app. */
  href: string;
  /** Optional subtitle describing what the link opens (e.g. bot or session name). */
  subtitle?: string | undefined;
  variant?: AppVariant | undefined;
  onDismiss: () => void;
}

/**
 * Dismissible mobile web banner offering a one-tap handoff into the native Pokebots app via
 * `openbot://open?...`. Works on iOS Safari with free Apple Personal Team signing without requiring
 * paid Universal Links entitlements.
 */
export function OpenInAppBanner(props: OpenInAppBannerProps) {
  const { t } = useText();
  return (
    <section class="open-in-app-banner" aria-label={t("server.setup.openApp")}>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        class="open-in-app-banner-close"
        aria-label={t("common.close")}
        onClick={props.onDismiss}
      >
        <X class="size-4" aria-hidden="true" />
      </Button>
      <div class="open-in-app-banner-brand">
        <AppLogo variant={props.variant ?? "production"} class="open-in-app-banner-logo" />
        <div class="open-in-app-banner-copy">
          <span class="open-in-app-banner-title">{PRODUCT_NAME}</span>
          <span class="open-in-app-banner-subtitle">{props.subtitle ?? t("server.setup.openApp")}</span>
        </div>
      </div>
      <Button as="a" size="sm" class="open-in-app-banner-action" href={props.href}>
        {t("server.setup.openApp")}
      </Button>
    </section>
  );
}
