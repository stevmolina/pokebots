import { Cloud, Laptop, Server } from "@pokebots/ui";
import allMachines from "./assets/machines/all-machines.webp";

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
    <span class="ui-server-mascot" aria-hidden="true">
      <img class="ui-server-mascot-art" src={allMachines} alt="" draggable={false} />
    </span>
  );
}
