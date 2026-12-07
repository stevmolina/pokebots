import { Button, Plug } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { createSignal } from "solid-js";
import { WizardDialog } from "../settings/IntegrationLayout";
import type { MarketplaceApp } from "./marketplace-model";
import type { MarketplaceScope } from "./marketplace-view";

/**
 * The confirmation before a custom MCP server is removed. The custom server page and a row that a
 * built-in integration replaces both ask with it. `onRemoved` runs after the host removed the server.
 */
export function RemoveServerDialog(props: {
  scope: MarketplaceScope;
  app: Extract<MarketplaceApp, { kind: "custom" }>;
  open: boolean;
  onClose: () => void;
  onRemoved?: (() => void) | undefined;
}) {
  const { t } = useText();
  const [busy, setBusy] = createSignal(false);
  const remove = () => {
    setBusy(true);
    void props.scope.model.removeServer(props.app.server.id).then((removed) => {
      setBusy(false);
      if (!removed) return;
      props.onClose();
      props.onRemoved?.();
    });
  };
  return (
    <WizardDialog
      open={props.open}
      closeLabel={t("common.close")}
      dismissible={!busy()}
      onClose={() => {
        if (!busy()) props.onClose();
      }}
      logo={<Plug aria-hidden="true" />}
      link="broken"
      title={t("marketplace.app.remove.confirmTitle", { name: props.app.name })}
      description={t("marketplace.app.remove.description")}
      footer={
        <>
          <Button type="button" variant="outline" disabled={busy()} onClick={props.onClose}>
            {t("marketplace.app.remove.keep")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            loading={busy()}
            data-cuelume-tap="close"
            data-cuelume-emphasis="strong"
            onClick={remove}
          >
            {t("marketplace.app.remove.action")}
          </Button>
        </>
      }
    />
  );
}
