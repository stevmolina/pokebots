// The switch "Let Bot OS on this computer manage my bots". It is local only, with no Team API route: it
// opens a door for programs that run as the OS user of this computer, and those programs prove
// themselves with a file on this disk. A remote member could not use the door, and must not be able to
// open or close it. So there is no `remote` branch here, and the row is hidden for a joined server.

import { isBoolean } from "@pokebots/contracts/runtime-values";
import { runCauseEffect } from "../../backend/effect-boundary";
import type { LocalAccessServer } from "../local-access-server";
import { handler, type IpcGroupHandlers, payloadHandler } from "./define-ipc-group";

export interface LocalAccessIpcDependencies {
  localAccess: LocalAccessServer;
}

/** The answers hold the switch and its state only: the token and the port never go to the renderer. */
export function localAccessIpcHandlers({
  localAccess,
}: LocalAccessIpcDependencies): Pick<IpcGroupHandlers, "localAccess"> {
  return {
    localAccess: {
      get: handler(() => localAccess.status()),
      setEnabled: payloadHandler(decodeEnabled, (enabled) => runCauseEffect(localAccess.setEnabled(enabled))),
    },
  };
}

function decodeEnabled(value: unknown): boolean {
  if (!isBoolean(value)) throw new Error("A boolean is required.");
  return value;
}
