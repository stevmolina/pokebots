import type { ShiplyDevice } from "@pokebots/contracts/team-protocol/shiply-v1";
import { Button } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { Show } from "solid-js";
import { AVAILABILITY_KEY, WHERE_KEY } from "./shiply-format";

export function ShiplyDeviceRow(props: {
  device: ShiplyDevice;
  /** The server is the computer of the person, so its devices are "This computer". */
  ownComputer: boolean;
  serverName: string | undefined;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t, format } = useText();
  const place = () => {
    const { where, computer } = props.device;
    if (where === "local" && !props.ownComputer) return computer ?? props.serverName ?? t("shiply.where.computer");
    if (where === "host" && computer) return computer;
    return t(WHERE_KEY[where]);
  };
  const usable = () => props.device.availability === "available";
  const price = () =>
    props.device.free
      ? t("shiply.cost.free")
      : t("shiply.cost.estimate", { amount: format.currencyUsd(props.device.estimatedCents / 100) });
  return (
    <Button
      type="button"
      variant="ghost"
      class="shiply-row"
      aria-pressed={props.selected ? "true" : "false"}
      disabled={!usable()}
      onClick={() => props.onSelect()}
    >
      <span class="shiply-row-text">
        <span class="shiply-row-name">{props.device.name}</span>
        <span class="shiply-muted">
          {place()} · {props.device.model ?? props.device.os}
          <Show when={!usable()}>
            {" "}
            · {props.device.note ?? t(AVAILABILITY_KEY[props.device.availability])}
          </Show>
        </span>
      </span>
      <span class="shiply-row-price">{price()}</span>
    </Button>
  );
}
