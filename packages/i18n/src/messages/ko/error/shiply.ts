import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/shiply";

export const messages = {
  "error.shiply.agentExternalChat": "다른 앱에서 온 채팅은 기기를 사용할 수 없습니다.",
  "error.shiply.agentNotLinked": "요청한 사람에게 연결된 Shiply 계정이 없습니다. '기기'에서 연결할 수 있습니다.",
  "error.shiply.agentSeveralPeople":
    "이번 차례에 여러 사람이 요청하여 에이전트가 Shiply 계정을 사용할 수 없습니다. 한 사람이 요청을 보내야 합니다.",
  "error.shiply.badAnswer": "Shiply가 이 앱에서 읽을 수 없는 응답을 보냈습니다.",
  "error.shiply.codeExpired": "연결 코드가 만료되었습니다. 연결을 다시 시작하세요.",
  "error.shiply.costChanged": "기기 비용이 변경되었습니다. 승인하기 전에 다시 확인하세요.",
  "error.shiply.failed": "Shiply 작업이 실패했습니다.",
  "error.shiply.linkDenied": "Shiply 페이지에서 연결이 거부되었습니다.",
  "error.shiply.linkExpired": "Shiply 연결이 종료되었습니다. 계정을 다시 연결하세요.",
  "error.shiply.linkFailed": "이 컴퓨터에 Shiply 연결을 저장할 수 없습니다.",
  "error.shiply.linkRevoked": "Shiply에서 이 연결이 삭제되었습니다. 계정을 다시 연결하세요.",
  "error.shiply.notLinked": "연결된 Shiply 계정이 없습니다.",
  "error.shiply.offerOff": "이 컴퓨터는 기기를 제공하지 않습니다. '기기'에서 켜세요.",
  "error.shiply.offerUnsupported": "이 컴퓨터에는 제공할 시뮬레이터가 없습니다.",
  "error.shiply.offline": "Shiply에 연결할 수 없습니다. 나중에 다시 시도하세요.",
  "error.shiply.ownerOnly": "이 컴퓨터의 소유자만 기기를 제공할 수 있습니다.",
  "error.shiply.refused": "Shiply가 요청을 거부했습니다({code}).",
  "error.shiply.replayNotReady": "녹화가 아직 준비되지 않았습니다.",
  "error.shiply.requestEnded": "이 승인 요청이 종료되었습니다. 기기를 다시 시작하세요.",
  "error.shiply.requestNotFound": "이 승인 요청을 찾을 수 없습니다.",
  "error.shiply.unavailable": "이 서버에서는 Shiply를 사용할 수 없습니다.",
} as const satisfies PartialTranslation<typeof source>;
