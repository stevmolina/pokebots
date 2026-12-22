import type { ShiplyRequest } from "@pokebots/contracts/team-protocol/shiply-v1";
import { Button } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";

/** What a paid device costs, and the two answers. The button names the exact maximum that it sends. */
export function ShiplyApprovalBody(props: {
  request: ShiplyRequest;
  busy: boolean;
  onApprove: (maxCents: number) => void;
  onDismiss: () => void;
}) {
  const { t, format } = useText();
  const money = (cents: number) => format.currencyUsd(cents / 100);
  return (
    <div class="shiply-approval">
      <p class="shiply-reason">{props.request.reason}</p>
      <dl class="shiply-facts">
        <dt>{t("shiply.approval.device")}</dt>
        <dd>{props.request.device.name}</dd>
        <dt>{t("shiply.approval.provider")}</dt>
        <dd>{props.request.approval.provider}</dd>
        <dt>{t("shiply.approval.time")}</dt>
        <dd>{t("shiply.approval.minutes", { count: props.request.approval.minutes })}</dd>
        <dt>{t("shiply.approval.estimate")}</dt>
        <dd>{money(props.request.approval.estimatedCents)}</dd>
        <dt>{t("shiply.approval.maximum")}</dt>
        <dd>{money(props.request.approval.maxCents)}</dd>
      </dl>
      <div class="shiply-actions">
        <Button
          type="button"
          class="shiply-action"
          disabled={props.busy}
          onClick={() => props.onApprove(props.request.approval.maxCents)}
        >
          {t("shiply.approval.approve", { amount: money(props.request.approval.maxCents) })}
        </Button>
        <Button
          type="button"
          variant="ghost"
          class="shiply-action"
          disabled={props.busy}
          onClick={() => props.onDismiss()}
        >
          {t("shiply.approval.notNow")}
        </Button>
      </div>
    </div>
  );
}
