// What main answers on the `shiply` channels. The contract decoders are strict and bounded, so this
// boundary uses them.

export {
  decodeShiplyControlResult as decodeShiplyControlFromMain,
  decodeShiplyDeviceList as decodeShiplyDeviceListFromMain,
  decodeShiplyFrameResult as decodeShiplyFrameFromMain,
  decodeShiplyReplayChunk as decodeShiplyReplayFromMain,
  decodeShiplyRequest as decodeShiplyRequestFromMain,
  decodeShiplyRoute as decodeShiplyRouteFromMain,
  decodeShiplySession as decodeShiplySessionFromMain,
  decodeShiplySessionList as decodeShiplySessionListFromMain,
  decodeShiplyStartResult as decodeShiplyStartFromMain,
  decodeShiplyStatus as decodeShiplyStatusFromMain,
  decodeShiplyStopResult as decodeShiplyStopFromMain,
} from "@pokebots/contracts/team-protocol/shiply-v1";
