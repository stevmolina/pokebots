import { Cloud, Laptop, Layers, Server } from "@pokebots/ui";

export function MachineIcon(props: { local: boolean; hosted?: boolean | undefined }) {
  return (
    <span class="server-rail-logo ui-machine-icon" aria-hidden="true">
      {props.local ? <Laptop /> : props.hosted ? <Cloud /> : <Server />}
    </span>
  );
}

/** The mark of the "All machines" view. */
export function AllMachinesMark() {
  return (
    <span class="server-rail-logo ui-machine-icon" aria-hidden="true">
      <Layers />
    </span>
  );
}
